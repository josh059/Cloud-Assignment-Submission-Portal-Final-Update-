// CASP — lecturer dashboard page logic

(function () {
  "use strict";

  const API_BASE_URL = window.CASP_CONFIG.API_BASE_URL;

  const tbody = document.getElementById("submissions-body");
  const filterInput = document.getElementById("filterCourse");
  const refreshBtn = document.getElementById("refresh-btn");
  const userChip = document.getElementById("user-chip");
  const signoutBtn = document.getElementById("signout-btn");
  const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

  const materialForm = document.getElementById("material-upload-form");
  const materialCourseInput = document.getElementById("materialCourseCode");
  const materialTitleInput = document.getElementById("materialTitle");
  const materialNotesInput = document.getElementById("materialNotes");
  const materialDropzone = document.getElementById("material-dropzone");
  const materialDropzoneText = document.getElementById("material-dropzone-text");
  const materialFileInput = document.getElementById("materialFileInput");
  const materialSubmitBtn = document.getElementById("material-submit-btn");
  const materialErrorEl = document.getElementById("material-form-error");
  const materialSuccessEl = document.getElementById("material-form-success");

  let idToken = null;

  // ---- Auth guard: only signed-in lecturers may see this page ----
  window.CaspAuth.requireAuth("lecturer").then(({ claims, session }) => {
    idToken = window.CaspAuth.getIdToken(session);
    userChip.innerHTML = `Signed in as <strong>${escapeHtml(claims.name)}</strong>`;
    loadSubmissions();
  });

  signoutBtn.addEventListener("click", () => {
    window.CaspAuth.signOut();
    window.location.href = "login.html";
  });

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str == null ? "" : String(str);
    return div.innerHTML;
  }

  function formatBytes(bytes) {
    if (bytes == null) return "—";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  function renderLoading() {
    tbody.innerHTML = `<tr><td colspan="7" class="state-row"><span class="spinner"></span>Loading submissions…</td></tr>`;
  }

  function renderError(message) {
    tbody.innerHTML = `<tr><td colspan="7" class="state-row error">${escapeHtml(message)}</td></tr>`;
  }

  function renderEmpty(courseCode) {
    const scope = courseCode ? `for course "${escapeHtml(courseCode)}"` : "yet";
    tbody.innerHTML = `<tr><td colspan="7" class="state-row">No submissions ${scope}.</td></tr>`;
  }

  function showMaterialError(message) {
    materialErrorEl.textContent = message;
    materialErrorEl.classList.add("is-visible");
    materialSuccessEl.classList.remove("is-visible");
  }

  function showMaterialSuccess(message) {
    materialSuccessEl.textContent = message;
    materialSuccessEl.classList.add("is-visible");
    materialErrorEl.classList.remove("is-visible");
  }

  function clearMaterialMessages() {
    materialErrorEl.textContent = "";
    materialSuccessEl.textContent = "";
    materialErrorEl.classList.remove("is-visible");
    materialSuccessEl.classList.remove("is-visible");
  }

  function updateMaterialDropzoneLabel() {
    const file = materialFileInput.files[0];
    if (!file) {
      materialDropzoneText.innerHTML = "<strong>Click to choose a file</strong> or drag it here - up to 15 MB";
      return;
    }
    materialDropzoneText.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span class="file-chip">${formatBytes(file.size)}</span>`;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(new Error("Could not read the selected file."));
      reader.readAsDataURL(file);
    });
  }

  function renderRows(submissions) {
    tbody.innerHTML = submissions
      .map((item) => {
        return `
          <tr data-submission-id="${escapeHtml(item.submissionId)}">
            <td>
              ${escapeHtml(item.studentName)}<br>
              <span class="mono">${escapeHtml(item.studentId)}</span>
            </td>
            <td><span class="course-pill">${escapeHtml(item.courseCode)}</span></td>
            <td>${escapeHtml(item.assignmentTitle)}</td>
            <td class="mono">${escapeHtml(item.fileName)}</td>
            <td class="mono">${escapeHtml(formatDate(item.submittedAt))}</td>
            <td class="mono">${escapeHtml(formatBytes(item.fileSizeBytes))}</td>
            <td><button class="btn btn-secondary download-btn" type="button">Download</button></td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll(".download-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const row = e.target.closest("tr");
        downloadSubmission(row.dataset.submissionId, btn);
      });
    });
  }

  async function loadSubmissions() {
    if (API_BASE_URL.includes("REPLACE-ME")) {
      renderError("The API endpoint hasn't been configured yet — update frontend/js/config.js after deploying the backend.");
      return;
    }
    if (!idToken) return;

    renderLoading();
    const courseCode = filterInput.value.trim();

    try {
      const url = new URL(`${API_BASE_URL}/assignments`);
      if (courseCode) url.searchParams.set("courseCode", courseCode);

      const response = await fetch(url.toString(), {
        headers: { Authorization: idToken },
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load submissions.");
      }

      if (!data.submissions || data.submissions.length === 0) {
        renderEmpty(courseCode);
        return;
      }

      renderRows(data.submissions);
    } catch (err) {
      renderError(err.message || "Could not reach the API. Please check your connection and try again.");
    }
  }

  async function downloadSubmission(submissionId, btn) {
    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Preparing…";

    try {
      const response = await fetch(`${API_BASE_URL}/assignments/${submissionId}/download`, {
        headers: { Authorization: idToken },
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not generate a download link.");
      }

      window.location.href = data.downloadUrl;
    } catch (err) {
      alert(err.message || "Could not download this submission. Please try again.");
    } finally {
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }

  ["dragenter", "dragover"].forEach((evt) =>
    materialDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      materialDropzone.classList.add("is-active");
    })
  );
  ["dragleave", "drop"].forEach((evt) =>
    materialDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      materialDropzone.classList.remove("is-active");
    })
  );
  materialDropzone.addEventListener("drop", (e) => {
    const dropped = e.dataTransfer.files;
    if (dropped && dropped.length) {
      materialFileInput.files = dropped;
      updateMaterialDropzoneLabel();
    }
  });
  materialFileInput.addEventListener("change", updateMaterialDropzoneLabel);

  materialForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMaterialMessages();

    const courseCode = materialCourseInput.value.trim();
    const assignmentTitle = materialTitleInput.value.trim();
    const notes = materialNotesInput.value.trim();
    const file = materialFileInput.files[0];

    if (!courseCode || !assignmentTitle || !file) {
      showMaterialError("Please enter the course, assignment title, and assignment file.");
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      showMaterialError("That file is larger than the 15 MB limit. Please compress it and try again.");
      return;
    }

    if (API_BASE_URL.includes("REPLACE-ME")) {
      showMaterialError("The API endpoint hasn't been configured yet — update frontend/js/config.js after deploying the backend.");
      return;
    }

    if (!idToken) {
      showMaterialError("Your session isn't ready yet — please wait a moment and try again.");
      return;
    }

    materialSubmitBtn.disabled = true;
    materialSubmitBtn.textContent = "Uploading...";

    try {
      const fileContentBase64 = await fileToBase64(file);
      const response = await fetch(`${API_BASE_URL}/assignment-materials`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: idToken,
        },
        body: JSON.stringify({
          courseCode,
          assignmentTitle,
          notes,
          fileName: file.name,
          fileType: file.type || "application/octet-stream",
          fileContentBase64,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "The assignment material could not be uploaded. Please try again.");
      }

      showMaterialSuccess(`${data.fileName} is now available to students in ${data.courseCode}.`);
      materialForm.reset();
      updateMaterialDropzoneLabel();
    } catch (err) {
      showMaterialError(err.message || "Something went wrong while uploading. Please check your connection and try again.");
    } finally {
      materialSubmitBtn.disabled = false;
      materialSubmitBtn.textContent = "Upload for students";
    }
  });

  refreshBtn.addEventListener("click", loadSubmissions);
  filterInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadSubmissions();
  });
})();
