// CASP — sign-up page logic

(function () {
  "use strict";

  const signupForm = document.getElementById("signup-form");
  const verifyForm = document.getElementById("verify-form");
  const signupError = document.getElementById("signup-error");
  const verifyError = document.getElementById("verify-error");
  const verifySuccess = document.getElementById("verify-success");
  const signupBtn = document.getElementById("signup-btn");
  const verifyBtn = document.getElementById("verify-btn");
  const resendBtn = document.getElementById("resend-btn");
  const roleSelect = document.getElementById("role");
  const idNumberLabel = document.getElementById("idNumberLabel");
  const idNumberHint = document.getElementById("idNumberHint");

  let pendingEmail = "";

  function showError(el, message) {
    el.textContent = message;
    el.classList.add("is-visible");
  }
  function clearError(el) {
    el.textContent = "";
    el.classList.remove("is-visible");
  }

  roleSelect.addEventListener("change", () => {
    if (roleSelect.value === "lecturer") {
      idNumberLabel.textContent = "Staff ID";
      idNumberHint.textContent = "Your GCAA / institution staff ID.";
    } else {
      idNumberLabel.textContent = "Student ID";
      idNumberHint.textContent = "Your student ID (students) or staff ID (lecturers).";
    }
  });

  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError(signupError);

    const fullName = document.getElementById("fullName").value.trim();
    const role = roleSelect.value;
    const idNumber = document.getElementById("idNumber").value.trim();
    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;
    const confirmPassword = document.getElementById("confirmPassword").value;

    if (!fullName || !role || !idNumber || !email || !password) {
      showError(signupError, "Please fill in every field.");
      return;
    }
    if (password !== confirmPassword) {
      showError(signupError, "Passwords don't match.");
      return;
    }
    if (password.length < 8) {
      showError(signupError, "Password must be at least 8 characters.");
      return;
    }
    if (!window.CaspAuth.isConfigured()) {
      showError(signupError, "Cognito hasn't been configured yet — update frontend/js/cognito-config.js after creating the User Pool.");
      return;
    }

    signupBtn.disabled = true;
    signupBtn.textContent = "Creating account…";

    try {
      await window.CaspAuth.signUp({ email, password, fullName, idNumber, role });
      pendingEmail = email;
      document.getElementById("verify-email-display").textContent = email;
      signupForm.style.display = "none";
      verifyForm.style.display = "block";
    } catch (err) {
      showError(signupError, err.message || "Could not create the account. Please try again.");
    } finally {
      signupBtn.disabled = false;
      signupBtn.textContent = "Create account";
    }
  });

  verifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError(verifyError);
    verifySuccess.classList.remove("is-visible");

    const code = document.getElementById("verifyCode").value.trim();
    if (!code) {
      showError(verifyError, "Enter the code from your email.");
      return;
    }

    verifyBtn.disabled = true;
    verifyBtn.textContent = "Verifying…";

    try {
      await window.CaspAuth.confirmSignUp(pendingEmail, code);
      verifySuccess.textContent = "Account verified! Redirecting to sign in…";
      verifySuccess.classList.add("is-visible");
      setTimeout(() => {
        window.location.href = "login.html";
      }, 1200);
    } catch (err) {
      showError(verifyError, err.message || "That code didn't work. Please try again.");
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = "Verify and continue";
    }
  });

  resendBtn.addEventListener("click", async () => {
    clearError(verifyError);
    resendBtn.disabled = true;
    resendBtn.textContent = "Sending…";
    try {
      await window.CaspAuth.resendConfirmationCode(pendingEmail);
      verifySuccess.textContent = "A new code is on its way.";
      verifySuccess.classList.add("is-visible");
    } catch (err) {
      showError(verifyError, err.message || "Could not resend the code.");
    } finally {
      resendBtn.disabled = false;
      resendBtn.textContent = "Resend code";
    }
  });
})();
