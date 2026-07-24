// CASP — student upload page logic

(function () {
  "use strict";

  const API_BASE_URL = window.CASP_CONFIG.API_BASE_URL;
  const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

  const form = document.getElementById("upload-form");
  const dropzone = document.getElementById("dropzone");
  const dropzoneText = document.getElementById("dropzone-text");
  const fileInput = document.getElementById("fileInput");
  const submitBtn = document.getElementById("submit-btn");
  const errorEl = document.getElementById("form-error");
  const receipt = document.getElementById("receipt");
  const submitAnotherBtn = document.getElementById("submit-another");
  const userChip = document.getElementById("user-chip");
  const signoutBtn = document.getElementById("signout-btn");
  const materialsList = document.getElementById("materials-list");
  const materialsRefreshBtn = document.getElementById("materials-refresh-btn");
  const materialsCourseFilter = document.getElementById("materialsCourseFilter");

  let idToken = null;

  // ---- Auth guard: only signed-in students may see this page ----
  window.CaspAuth.requireAuth("student").then(({ claims, session }) => {
    idToken = window.CaspAuth.getIdToken(session);
    userChip.innerHTML = `Signed in as <strong>${escapeHtml(claims.name)}</strong>`;
    document.getElementById("studentName").value = claims.name;
    document.getElementById("studentId").value = claims.userId;
    loadMaterials();
  });

  signoutBtn.addEventListener("click", () => {
    window.CaspAuth.signOut();
    window.location.href = "login.html";
  });

  function showError(message) {
    errorEl.textContent = message;
    errorEl.classList.add("is-visible");
  }

  function clearError() {
    errorEl.textContent = "";
    errorEl.classList.remove("is-visible");
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str == null ? "" : String(str);
    return div.innerHTML;
  }

  function formatDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  function renderMaterialsLoading() {
    materialsList.innerHTML = `<div class="state-row"><span class="spinner"></span>Loading assignment files...</div>`;
  }

  function renderMaterialsError(message) {
    materialsList.innerHTML = `<div class="state-row error">${escapeHtml(message)}</div>`;
  }

  function renderMaterialsEmpty(courseCode) {
    const scope = courseCode ? ` for ${escapeHtml(courseCode)}` : "";
    materialsList.innerHTML = `<div class="state-row">No assignment files${scope} yet.</div>`;
  }

  function renderMaterials(materials) {
    materialsList.innerHTML = materials
      .map((item) => {
        return `
          <article class="material-card" data-material-id="${escapeHtml(item.materialId)}">
            <div>
              <div class="material-card-title">${escapeHtml(item.assignmentTitle)}</div>
              <div class="material-card-meta">
                <span class="course-pill">${escapeHtml(item.courseCode)}</span>
                <span>${escapeHtml(item.fileName)}</span>
                <span>${escapeHtml(formatBytes(item.fileSizeBytes))}</span>
              </div>
              ${
                item.notes
                  ? `<p class="material-card-notes">${escapeHtml(item.notes)}</p>`
                  : ""
              }
              <div class="mono">Uploaded by ${escapeHtml(item.lecturerName)} on ${escapeHtml(formatDate(item.uploadedAt))}</div>
            </div>
            <button class="btn btn-secondary material-download-btn" type="button">Download</button>
          </article>
        `;
      })
      .join("");

    materialsList.querySelectorAll(".material-download-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const card = e.target.closest(".material-card");
        downloadMaterial(card.dataset.materialId, btn);
      });
    });
  }

  // Drag-and-drop affordance
  ["dragenter", "dragover"].forEach((evt) =>
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add("is-active");
    })
  );
  ["dragleave", "drop"].forEach((evt) =>
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-active");
    })
  );
  dropzone.addEventListener("drop", (e) => {
    const dropped = e.dataTransfer.files;
    if (dropped && dropped.length) {
      fileInput.files = dropped;
      updateDropzoneLabel();
    }
  });
  fileInput.addEventListener("change", updateDropzoneLabel);

  function updateDropzoneLabel() {
    const file = fileInput.files[0];
    if (!file) {
      dropzoneText.innerHTML = "<strong>Click to choose a file</strong> or drag it here — up to 15 MB";
      return;
    }
    dropzoneText.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span class="file-chip">${formatBytes(file.size)}</span>`;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(new Error("Could not read the selected file."));
      reader.readAsDataURL(file);
    });
  }

  async function loadMaterials() {
    if (API_BASE_URL.includes("REPLACE-ME")) {
      renderMaterialsError("The API endpoint hasn't been configured yet — update frontend/js/config.js after deploying the backend.");
      return;
    }
    if (!idToken) return;

    renderMaterialsLoading();
    const courseCode = materialsCourseFilter.value.trim();

    try {
      const url = new URL(`${API_BASE_URL}/assignment-materials`);
      if (courseCode) url.searchParams.set("courseCode", courseCode);

      const response = await fetch(url.toString(), {
        headers: { Authorization: idToken },
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load assignment files.");
      }

      if (!data.materials || data.materials.length === 0) {
        renderMaterialsEmpty(courseCode);
        return;
      }

      renderMaterials(data.materials);
    } catch (err) {
      renderMaterialsError(err.message || "Could not reach the API. Please check your connection and try again.");
    }
  }

  async function downloadMaterial(materialId, btn) {
    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Preparing...";

    try {
      const response = await fetch(`${API_BASE_URL}/assignment-materials/${materialId}/download`, {
        headers: { Authorization: idToken },
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not generate a download link.");
      }

      window.location.href = data.downloadUrl;
    } catch (err) {
      alert(err.message || "Could not download this assignment file. Please try again.");
    } finally {
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError();

    const courseCode = document.getElementById("courseCode").value.trim();
    const assignmentTitle = document.getElementById("assignmentTitle").value.trim();
    const file = fileInput.files[0];

    if (!courseCode || !assignmentTitle || !file) {
      showError("Please fill in every field and choose a file before submitting.");
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      showError("That file is larger than the 15 MB limit. Please compress it and try again.");
      return;
    }

    if (API_BASE_URL.includes("REPLACE-ME")) {
      showError("The API endpoint hasn't been configured yet — update frontend/js/config.js after deploying the backend.");
      return;
    }

    if (!idToken) {
      showError("Your session isn't ready yet — please wait a moment and try again.");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Uploading…";

    try {
      const fileContentBase64 = await fileToBase64(file);

      const response = await fetch(`${API_BASE_URL}/assignments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: idToken,
        },
        body: JSON.stringify({
          courseCode,
          assignmentTitle,
          fileName: file.name,
          fileType: file.type || "application/octet-stream",
          fileContentBase64,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "The submission could not be completed. Please try again.");
      }

      showReceipt(data);
      document.getElementById("courseCode").value = "";
      document.getElementById("assignmentTitle").value = "";
      fileInput.value = "";
      updateDropzoneLabel();
    } catch (err) {
      showError(err.message || "Something went wrong while submitting. Please check your connection and try again.");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit assignment";
    }
  });

  function showReceipt(data) {
    const submittedDate = new Date(data.submittedAt);
    document.getElementById("stamp-time").textContent = submittedDate.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    document.getElementById("rc-id").textContent = data.submissionId;
    document.getElementById("rc-course").textContent = data.courseCode;
    document.getElementById("rc-file").textContent = data.fileName;
    document.getElementById("rc-time").textContent = submittedDate.toLocaleString();

    form.style.display = "none";
    receipt.classList.add("is-visible");
  }

  submitAnotherBtn.addEventListener("click", () => {
    receipt.classList.remove("is-visible");
    form.style.display = "block";
  });

  materialsRefreshBtn.addEventListener("click", loadMaterials);
  materialsCourseFilter.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadMaterials();
  });
})();
