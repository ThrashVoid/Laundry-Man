// Smart Laundry local-first login. Registered users authenticate with registration number and Wi-Fi password.
const studentIDInput = document.getElementById("studentID");
const passwordInput = document.getElementById("password");
const loginButton = document.getElementById("loginButton");
const message = document.getElementById("message");

loginButton.addEventListener("click", function () {
    const enteredID = studentIDInput.value.trim();
    const enteredPassword = passwordInput.value;
    if (!enteredID || !enteredPassword) {
        message.textContent = "Please enter your registration number and Wi-Fi password.";
        message.className = "message error";
        return;
    }
    if (enteredID === "1234" && enteredPassword === "1234") {
        LaundryApp.clearSession();
        localStorage.setItem("adminSession", JSON.stringify({ username: "1234", name: "Laundry Administrator", role: "admin" }));
        window.location.href = "admin.html";
        return;
    }
    const student = LaundryApp.getUsers().find(user => user.studentID === enteredID && user.password === enteredPassword);
    if (!student) {
        message.textContent = "Invalid registration number or Wi-Fi password.";
        message.className = "message error";
        return;
    }
    message.textContent = "Login successful!";
    message.className = "message success";
    loginButton.disabled = true;
    loginButton.textContent = "Opening dashboard...";
    LaundryApp.clearSession();
    localStorage.setItem("loggedInStudent", JSON.stringify(student));
    setTimeout(() => { window.location.href = "dashboard.html"; }, 500);
});
