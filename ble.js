/* SLWS BLE bridge. Web Bluetooth can connect only after a deliberate user action. */
window.SLWSBluetooth = (() => {
  const SERVICE_UUID = 'f0d70001-0451-4000-b000-000000000001';
  const CHARACTERISTICS = {
    deviceInfo: 'f0d70002-0451-4000-b000-000000000001',
    command: 'f0d70003-0451-4000-b000-000000000001',
    response: 'f0d70004-0451-4000-b000-000000000001',
    machineStatus: 'f0d70005-0451-4000-b000-000000000001'
  };
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let device;
  let commandCharacteristic;
  let responseCharacteristic;
  let pendingNfcScan;
  const waiters = new Map();

  const emit = (name, detail = {}) => window.dispatchEvent(new CustomEvent(`slws:ble:${name}`, { detail }));
  const supported = () => Boolean(navigator.bluetooth);
  const currentState = () => ({ connected: Boolean(device?.gatt?.connected), deviceName: device?.name || '' });

  function setStoredConnection(connected) {
    if (window.LaundryApp) LaundryApp.saveHardware({ connected, deviceName: device?.name || '', lastSeenAt: connected ? new Date().toISOString() : LaundryApp.getHardware().lastSeenAt });
  }

  function applyMachineUpdate(payload) {
    if (!window.LaundryApp || !payload.machineID) return;
    const machines = LaundryApp.getMachines().map(machine => machine.id === payload.machineID ? {
      ...machine,
      status: payload.status || machine.status,
      note: payload.note || machine.note,
      runningUntil: payload.runningUntil || ''
    } : machine);
    LaundryApp.saveMachines(machines);
    emit('machine-update', { machineID: payload.machineID });
  }

  function handleResponse(event) {
    const raw = decoder.decode(event.target.value);
    let payload;
    try { payload = JSON.parse(raw); } catch { emit('message', { raw }); return; }
    if (payload.type === 'nfc_result') {
      if (pendingNfcScan) {
        clearTimeout(pendingNfcScan.timeout);
        pendingNfcScan.resolve(payload);
        pendingNfcScan = null;
      }
      return;
    }
    const waiter = waiters.get(payload.type);
    if (waiter) { clearTimeout(waiter.timeout); waiters.delete(payload.type); waiter.resolve(payload); }
    if (payload.type === 'machine_status') applyMachineUpdate(payload);
    emit('message', payload);
  }

  function handleDisconnect() {
    commandCharacteristic = null;
    responseCharacteristic = null;
    setStoredConnection(false);
    if (pendingNfcScan) {
      clearTimeout(pendingNfcScan.timeout);
      pendingNfcScan.reject(new Error('Laundry controller disconnected before the card was read.'));
      pendingNfcScan = null;
    }
    emit('disconnected', currentState());
  }

  async function connect() {
    if (!supported()) throw new Error('Bluetooth is unavailable in this browser. Use recent Edge or Chrome on Windows/Android.');
    emit('scanning');
    device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE_UUID] }], optionalServices: [SERVICE_UUID] });
    device.addEventListener('gattserverdisconnected', handleDisconnect);
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_UUID);
    commandCharacteristic = await service.getCharacteristic(CHARACTERISTICS.command);
    responseCharacteristic = await service.getCharacteristic(CHARACTERISTICS.response);
    await responseCharacteristic.startNotifications();
    responseCharacteristic.addEventListener('characteristicvaluechanged', handleResponse);
    setStoredConnection(true);
    emit('connected', currentState());
    await send({ type: 'identify', client: 'slws-web' });
    return currentState();
  }

  async function send(payload) {
    if (!commandCharacteristic || !device?.gatt?.connected) throw new Error('Connect to the SLWS ESP32 first.');
    const data = encoder.encode(JSON.stringify(payload));
    if (commandCharacteristic.writeValueWithResponse) await commandCharacteristic.writeValueWithResponse(data);
    else await commandCharacteristic.writeValue(data);
  }

  async function scanNfcCard() {
    if (!device?.gatt?.connected) await connect();
    if (pendingNfcScan) throw new Error('A card scan is already in progress.');
    return new Promise(async (resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingNfcScan = null;
        reject(new Error('No card was detected. Hold the student ID card near the PN532 reader and try again.'));
      }, 15000);
      pendingNfcScan = { resolve, reject, timeout };
      try { await send({ type: 'nfc_scan' }); }
      catch (error) { clearTimeout(timeout); pendingNfcScan = null; reject(error); }
    });
  }

  function waitFor(type, timeoutMs = 12000) {
    if (waiters.has(type)) throw new Error(`The controller is already processing ${type}.`);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { waiters.delete(type); reject(new Error(`The controller did not confirm ${type} in time.`)); }, timeoutMs);
      waiters.set(type, { resolve, reject, timeout });
    });
  }

  async function setClock(iso = new Date().toISOString()) {
    const response = waitFor('clock_set'); await send({ type: 'clock_set', iso }); return response;
  }

  async function syncSchedule(packet) {
    if (!packet?.schedule || !packet.signature) throw new Error('A signed schedule is required.');
    // Keep each BLE write below conservative characteristic limits.
    const { signature, ...unsignedPacket } = packet;
    const raw = JSON.stringify(unsignedPacket), size = 340, total = Math.ceil(raw.length / size);
    for (let index = 0; index < total; index++) await send({ type: 'schedule_chunk', index, total, data: raw.slice(index * size, (index + 1) * size) });
    const response = waitFor('schedule_saved'); await send({ type: 'schedule_commit', signature }); return response;
  }

  async function pullHardwareEvents() {
    const response = waitFor('event_batch'); await send({ type: 'read_events' }); return response.events || [];
  }

  async function pushMachineSnapshot(machines, settings) {
    await send({ type: 'machine_snapshot', machines, settings, sentAt: new Date().toISOString() });
  }

  function disconnect() { if (device?.gatt?.connected) device.gatt.disconnect(); }
  return { SERVICE_UUID, CHARACTERISTICS, supported, connect, disconnect, send, scanNfcCard, setClock, syncSchedule, pullHardwareEvents, pushMachineSnapshot, currentState };
})();
