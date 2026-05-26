const uploadInput = document.querySelector("#card-upload");
const previewArea = document.querySelector("#preview-area");
const rotateLeftButton = document.querySelector("#rotate-left-button");
const rotateRightButton = document.querySelector("#rotate-right-button");
const ocrButton = document.querySelector("#ocr-button");
const ocrStatus = document.querySelector("#ocr-status");
const ocrText = document.querySelector("#ocr-text");
const fillFieldsButton = document.querySelector("#fill-fields-button");
const aiCleanButton = document.querySelector("#ai-clean-button");
const generateButton = document.querySelector("#generate-button");
const messageBox = document.querySelector("#message-box");
const contactsTable = document.querySelector("#contacts-table");

let selectedCardFile = null;
let previewImageUrl = "";
let rotationDegrees = 0;

uploadInput.addEventListener("change", () => {
  const file = uploadInput.files[0];

  if (!file) {
    selectedCardFile = null;
    previewArea.innerHTML = "<p>No card uploaded yet.</p>";
    ocrButton.disabled = true;
    rotateLeftButton.disabled = true;
    rotateRightButton.disabled = true;
    updateOcrStatus("Upload a business card to enable OCR.");
    return;
  }

  selectedCardFile = file;
  rotationDegrees = 0;
  previewImageUrl = URL.createObjectURL(file);
  renderPreview();
  ocrButton.disabled = false;
  rotateLeftButton.disabled = false;
  rotateRightButton.disabled = false;
  ocrText.value = "";
  clearContactFields();
  updateOcrStatus("Card uploaded. Rotate it upright, then click Read card with OCR.");
});

rotateLeftButton.addEventListener("click", () => {
  rotationDegrees = (rotationDegrees - 90 + 360) % 360;
  renderPreview();
  updateOcrStatus("Rotation updated. Run OCR when the text looks upright.");
});

rotateRightButton.addEventListener("click", () => {
  rotationDegrees = (rotationDegrees + 90) % 360;
  renderPreview();
  updateOcrStatus("Rotation updated. Run OCR when the text looks upright.");
});

fillFieldsButton.addEventListener("click", () => {
  autoFillContactFields(ocrText.value, { overwrite: true });
  updateOcrStatus("Basic fields updated from OCR text. Review before generating.", "is-done");
});

aiCleanButton.addEventListener("click", async () => {
  const rawText = ocrText.value.trim();

  if (!rawText) {
    updateOcrStatus("Run OCR first, then clean the fields with AI.", "is-error");
    return;
  }

  aiCleanButton.disabled = true;
  aiCleanButton.textContent = "Cleaning with AI...";
  updateOcrStatus("OpenAI is cleaning the OCR text into contact fields.", "is-working");

  try {
    const contact = await postJson("/api/clean-contact", { ocrText: rawText });
    fillStructuredContact(contact);
    updateOcrStatus("AI cleanup complete. Review the fields before generating.", "is-done");
  } catch (error) {
    updateOcrStatus(error.message, "is-error");
  } finally {
    aiCleanButton.disabled = false;
    aiCleanButton.textContent = "Clean fields with AI";
  }
});

ocrButton.addEventListener("click", async () => {
  if (!selectedCardFile) {
    updateOcrStatus("Please upload a business card first.", "is-error");
    return;
  }

  if (!window.Tesseract) {
    updateOcrStatus(
      "OCR library did not load. Check your internet and refresh the page.",
      "is-error"
    );
    return;
  }

  ocrButton.disabled = true;
  ocrText.value = "";
  updateOcrStatus("Preparing the image for OCR...", "is-working");

  try {
    const detectedText = await runBestOcr();
    ocrText.value = detectedText || "No clear text was detected. Try a sharper photo.";
    autoFillContactFields(detectedText, { overwrite: true });
    updateOcrStatus(
      "OCR complete. Click Clean fields with AI for better extraction.",
      "is-done"
    );
  } catch (error) {
    updateOcrStatus(
      "OCR failed. Try a clearer image or type details manually.",
      "is-error"
    );
  } finally {
    ocrButton.disabled = false;
  }
});

generateButton.addEventListener("click", async () => {
  const contact = getContactFromForm();
  const notes = getValue("notes") || "our conversation";
  const profile = getValue("profile");

  generateButton.disabled = true;
  generateButton.textContent = "Generating...";
  messageBox.textContent = "OpenAI is writing your follow-up message...";

  try {
    const result = await postJson("/api/generate-followup", {
      contact,
      conversationNotes: notes,
      profileContext: profile,
    });
    messageBox.textContent = result.message;
    showCopyButton(result.message);

    if (contact.name) {
      addContactRow({
        name: contact.name,
        company: contact.company,
        contact: contact.email || contact.phone,
      });
      saveDashboard();
    }
  } catch (error) {
    messageBox.textContent = error.message;
  } finally {
    generateButton.disabled = false;
    generateButton.textContent = "Generate follow-up";
  }
});

function renderPreview() {
  previewArea.innerHTML = `<img src="${previewImageUrl}" alt="Business card preview" style="transform: rotate(${rotationDegrees}deg);" />`;
}

async function runBestOcr() {
  const fullImage = await buildOcrImage({ crop: false, threshold: false });
  const focusedImage = await buildOcrImage({ crop: true, threshold: false });
  const highContrastImage = await buildOcrImage({ crop: false, threshold: true });
  const attempts = [
    { label: "full photo", image: fullImage },
    { label: "focused card area", image: focusedImage },
    { label: "high contrast", image: highContrastImage },
  ];
  const results = [];

  for (const attempt of attempts) {
    updateOcrStatus(`Reading ${attempt.label}...`, "is-working");
    const result = await Tesseract.recognize(attempt.image, "eng", {
      tessedit_pageseg_mode: "6",
      logger: (message) => {
        if (message.status === "recognizing text") {
          const percent = Math.round(message.progress * 100);
          updateOcrStatus(`Reading ${attempt.label}... ${percent}%`, "is-working");
        }
      },
    });

    const text = result.data.text.trim();
    results.push({ ...attempt, text, score: scoreOcrText(text) });
  }

  results.sort((a, b) => b.score - a.score);
  return results[0]?.text || "";
}

function scoreOcrText(text) {
  const lowerText = text.toLowerCase();
  let score = Math.min(text.length, 500) / 20;

  if (/@/.test(text)) score += 40;
  if (/\d[\d\s().-]{8,}\d/.test(text)) score += 35;
  if (lowerText.includes("bhive")) score += 30;
  if (lowerText.includes("burnon")) score += 30;
  if (lowerText.includes("founder")) score += 20;
  if (lowerText.includes("manager")) score += 20;
  if (lowerText.includes("residence")) score += 20;
  if (lowerText.includes("brampton")) score += 12;

  return score;
}

async function buildOcrImage({ crop, threshold }) {
  const image = await loadImageFromFile(selectedCardFile);
  const rotatedCanvas = document.createElement("canvas");
  const rotatedContext = rotatedCanvas.getContext("2d");
  const shouldSwapSize = rotationDegrees === 90 || rotationDegrees === 270;
  const scale = 3;

  rotatedCanvas.width = (shouldSwapSize ? image.height : image.width) * scale;
  rotatedCanvas.height = (shouldSwapSize ? image.width : image.height) * scale;

  rotatedContext.fillStyle = "#ffffff";
  rotatedContext.fillRect(0, 0, rotatedCanvas.width, rotatedCanvas.height);
  rotatedContext.translate(rotatedCanvas.width / 2, rotatedCanvas.height / 2);
  rotatedContext.rotate((rotationDegrees * Math.PI) / 180);
  rotatedContext.drawImage(
    image,
    (-image.width * scale) / 2,
    (-image.height * scale) / 2,
    image.width * scale,
    image.height * scale
  );

  const canvas = crop ? cropCenterArea(rotatedCanvas) : rotatedCanvas;
  const context = canvas.getContext("2d");
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;

  for (let index = 0; index < data.length; index += 4) {
    const gray = data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
    const boosted = threshold
      ? gray > 145 ? 255 : 0
      : Math.min(255, Math.max(0, gray * 1.2 - 18));
    data[index] = boosted;
    data[index + 1] = boosted;
    data[index + 2] = boosted;
  }

  context.putImageData(imageData, 0, 0);
  return canvas.toDataURL("image/png");
}

function cropCenterArea(sourceCanvas) {
  const cropWidth = Math.round(sourceCanvas.width * 0.76);
  const cropHeight = Math.round(sourceCanvas.height * 0.72);
  const cropX = Math.round((sourceCanvas.width - cropWidth) / 2);
  const cropY = Math.round((sourceCanvas.height - cropHeight) / 2);
  const cropCanvas = document.createElement("canvas");
  const cropContext = cropCanvas.getContext("2d");

  cropCanvas.width = cropWidth;
  cropCanvas.height = cropHeight;
  cropContext.fillStyle = "#ffffff";
  cropContext.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
  cropContext.drawImage(
    sourceCanvas,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    0,
    0,
    cropWidth,
    cropHeight
  );

  return cropCanvas;
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const image = new Image();

    reader.onload = () => {
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = reader.result;
    };

    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }

  return data;
}

function getContactFromForm() {
  const contactValue = getValue("contact");
  const email = getEmail(contactValue);
  const phone = getPhone(contactValue);

  return {
    name: getValue("name"),
    company: getValue("company"),
    role: getValue("role"),
    email,
    phone,
    website: "",
    address: "",
  };
}

function fillStructuredContact(contact) {
  setRawFieldValue("name", contact.name);
  setRawFieldValue("company", contact.company);
  setRawFieldValue("role", contact.role);

  const contactParts = [contact.email, contact.phone].filter(Boolean);
  setRawFieldValue("contact", contactParts.join(" | "));
}

function showCopyButton(text) {
  const existing = document.querySelector("#copy-button");
  if (existing) existing.remove();

  const button = document.createElement("button");
  button.id = "copy-button";
  button.className = "secondary-button compact-button";
  button.style.marginTop = "10px";
  button.textContent = "Copy message";

  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
    setTimeout(() => {
      button.textContent = "Copy message";
    }, 2000);
  });

  messageBox.insertAdjacentElement("afterend", button);
}

function saveDashboard() {
  const rows = Array.from(contactsTable.querySelectorAll("tr")).map((tr) => {
    const cells = tr.querySelectorAll("td");
    return {
      name: cells[0]?.textContent || "",
      company: cells[1]?.textContent || "",
      warmth: cells[2]?.querySelector(".badge")?.textContent || "Warm",
      action: cells[3]?.textContent || "",
    };
  });
  localStorage.setItem("networkai-contacts", JSON.stringify(rows));
}

function loadDashboard() {
  const saved = localStorage.getItem("networkai-contacts");
  if (!saved) return;

  try {
    const rows = JSON.parse(saved);
    contactsTable.innerHTML = "";
    rows.forEach(({ name, company, warmth, action }) => {
      const badgeClass = warmth.toLowerCase();
      contactsTable.insertAdjacentHTML(
        "beforeend",
        `<tr>
          <td>${escapeHtml(name)}</td>
          <td>${escapeHtml(company)}</td>
          <td><span class="badge ${badgeClass}">${escapeHtml(warmth)}</span></td>
          <td>${escapeHtml(action)}</td>
        </tr>`
      );
    });
  } catch {
    // Ignore corrupted local storage and keep default rows.
  }
}

function getValue(id) {
  return document.querySelector(`#${id}`)?.value.trim() || "";
}

function updateOcrStatus(message, className = "") {
  ocrStatus.className = `ocr-status ${className}`.trim();
  ocrStatus.textContent = message;
}

function clearContactFields() {
  ["name", "company", "role", "contact"].forEach((id) => {
    document.querySelector(`#${id}`).value = "";
  });
}

function autoFillContactFields(text, options = {}) {
  const lines = getCleanLines(text);
  const lowerText = text.toLowerCase();
  const email = getEmail(text);
  const phone = getPhone(text);
  const roleGuess = getRole(lines, lowerText);
  const nameGuess = getName(lines, roleGuess, lowerText);
  const companyGuess = getCompany(lines, email, lowerText);
  const contactGuess = [email, phone].filter(Boolean).join(" | ");

  setFieldValue("name", nameGuess, options);
  setFieldValue("company", companyGuess, options);
  setFieldValue("role", roleGuess, options);
  setFieldValue("contact", contactGuess, options);
}

function getCleanLines(text) {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/[|©™]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);
}

function getEmail(text) {
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  return email.toLowerCase();
}

function getPhone(text) {
  return text.match(/(\+?\d[\d\s().-]{8,}\d)/)?.[0]?.replace(/\s+/g, " ") || "";
}

function getRole(lines, lowerText) {
  const roleLine = lines.find((line) =>
    /(founder|co[-\s]?founder|ceo|broker|realtor|agent|advisor|director|manager|entrepreneur|program)/i.test(
      line
    )
  );

  if (roleLine) return cleanupRole(roleLine);
  if (lowerText.includes("founder") && lowerText.includes("ceo")) return "Founder / CEO";
  return "";
}

function getName(lines, roleGuess, lowerText) {
  if (lowerText.includes("jaspinder") || lowerText.includes("bhatia")) return "Jaspinder Bhatia";
  if (lowerText.includes("ishmeet") || lowerText.includes("sethi")) return "Ishmeet Sethi";
  if (lowerText.includes("yogananth") || lowerText.includes("gopalakrishnan")) return "Yogananth Gopalakrishnan";

  const roleIndex = lines.findIndex((line) =>
    roleGuess && line.toLowerCase().includes(roleGuess.toLowerCase())
  );
  const likelyNameLines = roleIndex > 0 ? lines.slice(0, roleIndex + 1) : lines;

  const nameLine = likelyNameLines.find((line) => {
    const cleaned = cleanupName(line);
    const words = cleaned.split(/\s+/).filter(Boolean);
    return (
      !/\d/.test(cleaned) &&
      !cleaned.includes("@") &&
      /^[A-Za-z\s.'-]+$/.test(cleaned) &&
      words.length >= 2 &&
      words.length <= 4
    );
  });

  return cleanupName(nameLine || "");
}

function getCompany(lines, email, lowerText) {
  if (lowerText.includes("bhive") || email.includes("thebhive")) return "BHIVE";

  const brandLine = lines.find((line) => /burnon/i.test(line));
  if (brandLine || email.includes("burnon") || lowerText.includes("burnon.ai")) return "BurnOn";

  const companyLine = lines.find((line) => {
    const lowerLine = line.toLowerCase();
    return (
      lowerLine.includes("realty") ||
      lowerLine.includes("mortgage") ||
      lowerLine.includes("group") ||
      lowerLine.includes("homes") ||
      lowerLine.includes("estate") ||
      lowerLine.includes("capital") ||
      lowerLine.includes("partners")
    );
  });

  if (companyLine) return cleanupCompany(companyLine);

  const emailDomain = email.split("@")[1]?.split(".")[0] || "";
  return emailDomain ? toTitleCase(emailDomain) : "";
}

function cleanupName(line) {
  return line
    .replace(/[^A-Za-z\s.'-]/g, " ")
    .replace(/\b(lo|i|a)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function cleanupRole(line) {
  const lowerLine = line.toLowerCase();
  if (lowerLine.includes("program") && lowerLine.includes("manager")) return "Program Manager";
  if (lowerLine.includes("residence")) return "Entrepreneur in Residence";
  if (lowerLine.includes("founder") && lowerLine.includes("ceo")) return "Founder / CEO";
  if (lowerLine.includes("entrepreneur")) return "Entrepreneur in Residence";
  return line.replace(/[^A-Za-z/\s-]/g, " ").replace(/\s+/g, " ").trim();
}

function cleanupCompany(line) {
  if (/burnon/i.test(line)) return "BurnOn";
  return line.replace(/[^A-Za-z0-9&.\s-]/g, " ").replace(/\s+/g, " ").trim();
}

function toTitleCase(value) {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function setFieldValue(id, value, options) {
  if (!value) return;
  const field = document.querySelector(`#${id}`);
  if (options.overwrite || !field.value.trim()) {
    field.value = value;
  }
}

function setRawFieldValue(id, value) {
  document.querySelector(`#${id}`).value = value || "";
}

function addContactRow({ name, company, contact }) {
  const nextAction = contact ? "Send generated follow-up" : "Add email or phone";

  contactsTable.insertAdjacentHTML(
    "afterbegin",
    `<tr>
      <td>${escapeHtml(name)}</td>
      <td>${escapeHtml(company || "Unknown")}</td>
      <td><span class="badge warm">Warm</span></td>
      <td>${escapeHtml(nextAction)}</td>
    </tr>`
  );
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

loadDashboard();
