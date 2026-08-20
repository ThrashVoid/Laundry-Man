/* Smart Laundry local data layer. Kept local-first so the existing demo works offline. */
window.LaundryApp = (() => {
  const KEYS = { users: "laundryUsers", machines: "laundryMachines", settings: "laundrySettings", bookings: "laundryBookings" };
  const demoUsers = [
    { studentID: "student", name: "Demo Student", email: "student@demo.local", password: "student", nfcUID: "", nfcLinked: false, nfcExempt: true }
  ];
  const defaults = {
    machines: [
      { id: "M01", name: "Washing Machine", status: "Available", note: "Ready to use" },
      { id: "M02", name: "Washing Machine", status: "Running", note: "18 minutes remaining" },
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
  const clearSession = () => {
    localStorage.removeItem("loggedInStudent");
    localStorage.removeItem("adminSession");
  };
  return { KEYS, demoUsers, getUsers, saveUsers, getMachines, saveMachines, getSettings, saveSettings, getBookings, saveBookings, isSunday, slots, statusClass, clearSession };
})();
