// CASP — sign-in page logic

(function () {
  "use strict";

  const loginForm = document.getElementById("login-form");
  const loginError = document.getElementById("login-error");
  const loginBtn = document.getElementById("login-btn");

  function showError(message) {
    loginError.textContent = message;
    loginError.classList.add("is-visible");
  }
  function clearError() {
    loginError.textContent = "";
    loginError.classList.remove("is-visible");
  }

  // If already signed in, skip straight to the right dashboard.
  window.CaspAuth.getCurrentSession()
    .then((session) => {
      const claims = window.CaspAuth.getClaims(session);
      window.location.href = claims.role === "lecturer" ? "dashboard.html" : "index.html";
    })
    .catch(() => {
      // Not signed in — stay on this page.
    });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError();

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    if (!email || !password) {
      showError("Enter your email and password.");
      return;
    }
    if (!window.CaspAuth.isConfigured()) {
      showError("Cognito hasn't been configured yet — update frontend/js/cognito-config.js after creating the User Pool.");
      return;
    }

    loginBtn.disabled = true;
    loginBtn.textContent = "Signing in…";

    try {
      const session = await window.CaspAuth.signIn(email, password);
      const claims = window.CaspAuth.getClaims(session);
      window.location.href = claims.role === "lecturer" ? "dashboard.html" : "index.html";
    } catch (err) {
      showError(err.message || "Could not sign in. Please check your email and password.");
      loginBtn.disabled = false;
      loginBtn.textContent = "Sign in";
    }
  });
})();
