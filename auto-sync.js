/* Admin-only orchestration. All authorization remains on the server. */
(function (root) {
  root.createLaundryAutoSync = function ({ ble, api, online = () => navigator.onLine,
    onState = () => {}, schedule = setTimeout, unschedule = clearTimeout, now = Date.now }) {
    let enabled = false, timer, running, abort, generation = 0, retry = 0, rerun = false;
    let receiptRevision = '', lastSuccess = null, forceClockSync = false;
    const publish = (status, message, extra = {}) => onState({ enabled, status, message, lastSuccess, ...extra });
    const later = delay => { unschedule(timer); if (enabled) timer = schedule(() => { void request(); }, delay); };
    async function cycle() {
      const token = generation;
      abort = new AbortController();
      const check = () => { if (!enabled || generation !== token || !online() || !ble.currentState().connected) throw Object.assign(new Error('Sync paused.'), { paused: true }); };
      try {
        check(); publish('syncing', 'Checking controller and uploading pending events…');
        const info = await ble.identify(); check();
        if (info.protocol !== 2 || !info.capabilities?.includes('auto_sync_v1')) {
          enabled = false; publish('firmware-required', `ESP32 protocol ${info.protocol || 1} is outdated. Flash firmware/slws_secure_controller (protocol 2); schedule sync is blocked to protect signed bookings.`); return;
        }
        if (!info.sdReady) throw new Error('Controller SD card is unavailable. Check the card and reconnect.');
        const events = await ble.pullHardwareEvents(); check();
        const result = await api.hardwareSync({ deviceId: info.deviceId, events }, { signal: abort.signal }); check();
        const packet = result.packet;
        if (packet?.version !== 2 || !packet.revision || packet.deviceId !== info.deviceId) throw new Error('Website and firmware sync versions do not match.');
        if (events.some(event => !result.acknowledgedEventIds?.includes(event.id))) throw new Error('Database did not acknowledge every event. Local logs retained.');
        // A signed clock update is required after boot; do not repeatedly move a running clock.
        if (forceClockSync || !info.rtcReady || Math.abs(info.epoch - result.clock.epoch) > 5) {
          await ble.setClock(result.clock);
          check();
          forceClockSync = false;
        }
        if (events.length) { await ble.acknowledgeEvents(result.acknowledgement); check(); }
        let installed = info;
        if (info.revision !== packet.revision) {
          publish('syncing', 'Online changes found. Installing signed schedule on SD…', { revision: packet.revision });
          installed = await ble.syncSchedule(packet); check();
          if (installed.revision !== packet.revision) throw new Error('Controller did not confirm the requested schedule.');
        }
        if (receiptRevision !== packet.revision) {
          await api.hardwareSync({ action: 'installed', deviceId: info.deviceId, revision: packet.revision, proof: installed.proof }, { signal: abort.signal }); check();
          receiptRevision = packet.revision;
        }
        retry = 0; lastSuccess = now();
        publish('synced', `Database and controller checked. ${events.length} event(s) uploaded.${info.relaysEnabled === false ? ' Relay outputs are disabled until hardware commissioning.' : ''}`, { revision: packet.revision });
        later(events.length === 16 || rerun ? 1000 : 15000);
      } catch (error) {
        if (generation !== token) return;
        if (error.status === 401 || error.status === 403) {
          enabled = false; publish('sign-in-required', 'Admin sign-in is required. Sign in with Google, then resume syncing.');
        } else if (error.paused || error.name === 'AbortError') {
          publish('paused', online() ? 'Pair the controller to resume.' : 'Internet offline. Local events will be uploaded after reconnecting.');
        } else {
          const delay = Math.min(120000, 15000 * 2 ** Math.min(++retry, 3));
          publish('retrying', `${error.message} Retrying in ${delay / 1000}s.`, { retryIn: delay }); later(delay);
        }
      } finally {
        abort = null;
        // A reconnect/resume can happen before the old BLE exchange settles.
        if (enabled && generation !== token) later(1000);
      }
    }
    function request() {
      if (!enabled) return Promise.resolve();
      if (running) { rerun = true; return running; }
      unschedule(timer); rerun = false;
      if (!online() || !ble.currentState().connected) {
        publish('paused', online() ? 'Pair the controller to resume.' : 'Internet offline. Sync will resume when the connection returns.');
        return Promise.resolve();
      }
      running = cycle().finally(() => { running = null; }); return running;
    }
    return {
      start() { if (!enabled) { enabled = true; generation++; retry = 0; receiptRevision = ''; } return request(); },
      request,
      stop(message = 'Automatic sync paused.') { enabled = false; generation++; unschedule(timer); abort?.abort(); publish('paused', message); },
      connectionChanged() {
        generation++;
        receiptRevision = '';
        forceClockSync = true;
        abort?.abort();
        unschedule(timer);
        if (enabled) later(1000);
      },
      get enabled() { return enabled; }
    };
  };
})(typeof window === 'undefined' ? globalThis : window);
