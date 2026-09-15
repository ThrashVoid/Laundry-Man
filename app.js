/* Smart Laundry local data layer. Kept local-first so the existing demo works offline. */
window.LaundryApp = (() => {
  const KEYS = { users: "laundryUsers", machines: "laundryMachines", settings: "laundrySettings", bookings: "laundryBookings", hardware: "slwsHardwareState" };
  const demoUsers = [
    { studentID: "student", name: "Demo Student", email: "student@demo.local", password: "student", nfcUID: "", nfcLinked: false, nfcExempt: true }
  ];
  const defaults = {
    machines: [
      { id: "M01", name: "Washing Machine", status: "Available", note: "Ready to use" },
      { id: "M02", name: "Washing Machine", status: "Running", note: "Cycle in progress", runningUntil: new Date(Date.now() + 18 * 60 * 1000).toISOString() },
      { id: "M03", name: "Washing Machine", status: "Reserved", note: "Available soon" }
    ],
    settings: { sundayMaintenance: true, openingHour: 8, closingHour: 18 }
  };
  const read = (key, fallback) => { try { const value = JSON.parse(localStorage.getItem(key)); return value ?? fallback; } catch { return fallback; } };
  const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  function init() {
    let users = read(KEYS.users, null);
    if (!Array.isArray(users)) {
      users = [...demoUsers];
      const registered = read("registeredStudent", null);
      if (registered && !users.some(item => item.studentID === registered.studentID)) users.push(registered);
    }
    users = users.filter(user => !["25ECE001", "25ECE002", "25ECE003"].includes(user.studentID));
    if (!users.some(user => user.studentID === "student")) users.push(demoUsers[0]);
    write(KEYS.users, users);
    if (!localStorage.getItem(KEYS.machines)) write(KEYS.machines, defaults.machines);
    else {
      const machines = read(KEYS.machines, defaults.machines).map(machine => {
        if (machine.status === "Running" && !machine.runningUntil) {
          return { ...machine, note: machine.note === "18 minutes remaining" ? "Cycle in progress" : machine.note, runningUntil: new Date(Date.now() + 18 * 60 * 1000).toISOString() };
        }
        return machine;
      });
      write(KEYS.machines, machines);
    }
    if (!localStorage.getItem(KEYS.settings)) write(KEYS.settings, defaults.settings);
  }
  init();
  const getUsers = () => read(KEYS.users, []);
  const saveUsers = users => write(KEYS.users, users);
  const getMachines = () => read(KEYS.machines, defaults.machines);
  const saveMachines = machines => write(KEYS.machines, machines);
  const getSettings = () => ({ ...defaults.settings, ...read(KEYS.settings, {}) });
  const saveSettings = settings => write(KEYS.settings, { ...getSettings(), ...settings });
  const getBookings = () => read(KEYS.bookings, []);
  const saveBookings = bookings => write(KEYS.bookings, bookings);
  const isSunday = value => value && new Date(`${value}T12:00:00`).getDay() === 0;
  const slots = () => { const { openingHour, closingHour } = getSettings(); return Array.from({ length: Math.max(0, closingHour - openingHour) }, (_, i) => `${String(openingHour + i).padStart(2, "0")}:00 - ${String(openingHour + i + 1).padStart(2, "0")}:00`); };
  const statusClass = value => `status-${String(value).toLowerCase().replace(/\s+/g, "-")}`;
  const getHardware = () => read(KEYS.hardware, { connected: false, deviceName: "", lastSeenAt: "", lastNfcUid: "" });
  const saveHardware = state => write(KEYS.hardware, { ...getHardware(), ...state });
  const remainingMinutes = machine => {
    if (!machine || machine.status !== "Running" || !machine.runningUntil) return null;
    return Math.max(0, Math.ceil((new Date(machine.runningUntil).getTime() - Date.now()) / 60000));
  };
  const machineAvailabilityText = machine => {
    const remaining = remainingMinutes(machine);
    if (remaining !== null) return remaining > 0 ? `${remaining} minute${remaining === 1 ? "" : "s"} remaining` : "Cycle complete — ready to use";
    return machine.note || (machine.status === "Available" ? "Ready to use" : "Status updated by admin");
  };
  const refreshMachineRuntime = () => {
    const machines = getMachines();
    let changed = false;
    const next = machines.map(machine => {
      if (machine.status === "Running" && remainingMinutes(machine) === 0) {
        changed = true;
        return { ...machine, status: "Available", note: "Ready to use", runningUntil: "" };
      }
      return machine;
    });
    if (changed) saveMachines(next);
    return next;
  };
  const clearSession = () => {
    localStorage.removeItem("loggedInStudent");
    localStorage.removeItem("adminSession");
  };  // Laundry tracking, wallet, payments and notifications
  const getLaundryData = () => read("laundryData", {
    weightLimit: 5,
    pricePerExtraKg: 20,
    emergencyFee: 50
  });

  const saveLaundryData = data => write("laundryData", {
    ...getLaundryData(),
    ...data
  });

  const getWallet = studentID => {
    const wallets = read("laundryWallets", {});
    return wallets[studentID] ?? 100;
  };

  const setWallet = (studentID, amount) => {
    const wallets = read("laundryWallets", {});
    wallets[studentID] = Math.max(0, Number(amount));
    write("laundryWallets", wallets);
    return wallets[studentID];
  };

  const addWalletMoney = (studentID, amount) => {
    return setWallet(studentID, getWallet(studentID) + Number(amount));
  };

  const getLaundryHistory = studentID => {
    const history = read("laundryHistory", []);
    return history.filter(item => item.studentID === studentID);
  };

  const addLaundryHistory = item => {
    const history = read("laundryHistory", []);
    history.push({
      ...item,
      createdAt: item.createdAt || new Date().toISOString()
    });
    write("laundryHistory", history);
    return item;
  };

  const getNotifications = studentID => {
    const notifications = read("laundryNotifications", []);
    return notifications.filter(item => item.studentID === studentID);
  };

  const addNotification = item => {
    const notifications = read("laundryNotifications", []);
    notifications.unshift({
      ...item,
      id: item.id || `N-${Date.now()}`,
      createdAt: new Date().toISOString(),
      read: false
    });
    write("laundryNotifications", notifications);
  };

  const markNotificationsRead = studentID => {
    const notifications = read("laundryNotifications", []);
    write(
      "laundryNotifications",
      notifications.map(item =>
        item.studentID === studentID ? { ...item, read: true } : item
      )
    );
  };

  const calculateExtraCharge = weight => {
    const settings = getLaundryData();
    const extraWeight = Math.max(0, Number(weight) - settings.weightLimit);
    return {
      extraWeight: Number(extraWeight.toFixed(2)),
      extraCharge: Math.ceil(extraWeight) * settings.pricePerExtraKg
    };
  };

  const createPayment = payment => {
    const payments = read("laundryPayments", []);
    const record = {
      ...payment,
      paymentID: `PAY-${Date.now()}`,
      status: "Paid",
      paidAt: new Date().toISOString()
    };
    payments.push(record);
    write("laundryPayments", payments);
    return record;
  };

  const getPayments = studentID => {
    const payments = read("laundryPayments", []);
    return payments.filter(item => item.studentID === studentID);
  };

  return {
    KEYS,
    demoUsers,
    getUsers,
    saveUsers,
    getMachines,
    saveMachines,
    getSettings,
    saveSettings,
    getBookings,
    saveBookings,
    getHardware,
    saveHardware,
    isSunday,
    slots,
    statusClass,
    remainingMinutes,
    machineAvailabilityText,
    refreshMachineRuntime,
    clearSession,

    // New laundry features
    getLaundryData,
    saveLaundryData,
    getWallet,
    setWallet,
    addWalletMoney,
    getLaundryHistory,
    addLaundryHistory,
    getNotifications,
    addNotification,
    markNotificationsRead,
    calculateExtraCharge,
    createPayment,
    getPayments
  };
})();

