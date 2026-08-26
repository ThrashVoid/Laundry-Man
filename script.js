// Manual login remains available for students only. Administrators authenticate with Google.
const studentIDInput = document.getElementById('studentID');
const passwordInput = document.getElementById('password');
const loginButton = document.getElementById('loginButton');
const message = document.getElementById('message');
loginButton.addEventListener('click', async () => {
  const studentID = studentIDInput.value.trim(), password = passwordInput.value;
  if (!studentID || !password) { message.textContent = 'Please enter your registration number and Wi-Fi password.'; message.className = 'message error'; return; }
  loginButton.disabled = true; loginButton.textContent = 'Signing in…';
  try { const result = await SLWSApi.login(studentID,password); localStorage.setItem('loggedInStudent',JSON.stringify(result.user)); location.href = result.user.role === 'admin' ? 'admin.html' : 'dashboard.html'; }
  catch(error) { message.textContent = error.message; message.className = 'message error'; loginButton.disabled = false; loginButton.textContent = 'Login to Dashboard'; }
});
