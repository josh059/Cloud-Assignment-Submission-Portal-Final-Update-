// CASP — Cognito auth wrapper.
//
// Thin wrapper around amazon-cognito-identity-js (loaded via CDN in each
// HTML page before this file). Provides sign-up, confirmation, sign-in,
// sign-out, and a requireAuth() guard used by the student and lecturer
// pages to gate access by role.

window.CaspAuth = (function () {
  "use strict";

  const poolData = {
    UserPoolId: window.CASP_COGNITO.USER_POOL_ID,
    ClientId: window.CASP_COGNITO.CLIENT_ID,
  };
  const userPool = new AmazonCognitoIdentity.CognitoUserPool(poolData);

  function isConfigured() {
    return !window.CASP_COGNITO.USER_POOL_ID.includes("REPLACE-ME");
  }

  function signUp({ email, password, fullName, idNumber, role }) {
    return new Promise((resolve, reject) => {
      const attributeList = [
        new AmazonCognitoIdentity.CognitoUserAttribute({ Name: "name", Value: fullName }),
        new AmazonCognitoIdentity.CognitoUserAttribute({ Name: "custom:role", Value: role }),
        new AmazonCognitoIdentity.CognitoUserAttribute({ Name: "custom:user_id", Value: idNumber }),
      ];
      userPool.signUp(email, password, attributeList, null, (err, result) => {
        if (err) return reject(err);
        resolve(result);
      });
    });
  }

  function confirmSignUp(email, code) {
    return new Promise((resolve, reject) => {
      const cognitoUser = new AmazonCognitoIdentity.CognitoUser({ Username: email, Pool: userPool });
      cognitoUser.confirmRegistration(code, true, (err, result) => {
        if (err) return reject(err);
        resolve(result);
      });
    });
  }

  function resendConfirmationCode(email) {
    return new Promise((resolve, reject) => {
      const cognitoUser = new AmazonCognitoIdentity.CognitoUser({ Username: email, Pool: userPool });
      cognitoUser.resendConfirmationCode((err, result) => {
        if (err) return reject(err);
        resolve(result);
      });
    });
  }

  function signIn(email, password) {
    return new Promise((resolve, reject) => {
      const authDetails = new AmazonCognitoIdentity.AuthenticationDetails({
        Username: email,
        Password: password,
      });
      const cognitoUser = new AmazonCognitoIdentity.CognitoUser({ Username: email, Pool: userPool });
      cognitoUser.authenticateUser(authDetails, {
        onSuccess: (session) => resolve(session),
        onFailure: (err) => reject(err),
      });
    });
  }

  function signOut() {
    const cognitoUser = userPool.getCurrentUser();
    if (cognitoUser) cognitoUser.signOut();
  }

  function getCurrentSession() {
    return new Promise((resolve, reject) => {
      const cognitoUser = userPool.getCurrentUser();
      if (!cognitoUser) return reject(new Error("No signed-in user."));
      cognitoUser.getSession((err, session) => {
        if (err) return reject(err);
        if (!session || !session.isValid()) return reject(new Error("Session is not valid."));
        resolve(session);
      });
    });
  }

  function getClaims(session) {
    const payload = session.getIdToken().payload;
    return {
      email: payload.email,
      name: payload.name,
      role: payload["custom:role"],
      userId: payload["custom:user_id"],
      sub: payload.sub,
    };
  }

  function getIdToken(session) {
    return session.getIdToken().getJwtToken();
  }

  /**
   * Guards a page: redirects to login.html if there's no valid session,
   * and redirects to the correct dashboard if the signed-in user's role
   * doesn't match what this page requires.
   *
   * @param {"student"|"lecturer"} requiredRole
   * @returns {Promise<{session: object, claims: object}>}
   */
  function requireAuth(requiredRole) {
    return getCurrentSession()
      .then((session) => {
        const claims = getClaims(session);
        if (claims.role !== requiredRole) {
          window.location.href = claims.role === "lecturer" ? "dashboard.html" : "index.html";
          return new Promise(() => {}); // halt further execution on this page
        }
        return { session, claims };
      })
      .catch(() => {
        window.location.href = "login.html";
        return new Promise(() => {});
      });
  }

  return {
    isConfigured,
    signUp,
    confirmSignUp,
    resendConfirmationCode,
    signIn,
    signOut,
    getCurrentSession,
    getClaims,
    getIdToken,
    requireAuth,
  };
})();
