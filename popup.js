const toggleButton = document.getElementById("toggle-visible");
const strokeColorInput = document.getElementById("stroke-color");
const strokeWidthInput = document.getElementById("stroke-width");
const strokeColorValue = document.getElementById("stroke-color-value");
const strokeWidthValue = document.getElementById("stroke-width-value");
const pointColorInput = document.getElementById("point-color");
const pointSizeInput = document.getElementById("point-size");
const pointSizeValue = document.getElementById("point-size-value");
const pointColorValue = document.getElementById("point-color-value");

let state = null;
let currentTabId = null;
const defaultStyle = {
  strokeColor: "#3b82f6",
  strokeWidth: 3,
  pointColor: "#f8fafc",
  pointSize: 5
};

function sendMessage(message, callback) {
  chrome.runtime.sendMessage(message, (response) => {
    if (chrome.runtime.lastError) {
      if (callback) callback(null);
      return;
    }
    if (callback) callback(response);
  });
}

function setButtonLabel() {
  if (!state) return;
  toggleButton.textContent = state.visible ? "Hide" : "Show";
  toggleButton.className = state.visible ? "secondary" : "primary";
}

function getActiveTabId(callback) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (chrome.runtime.lastError) {
      callback(null);
      return;
    }
    callback(tabs && tabs[0] ? tabs[0].id : null);
  });
}

async function loadState() {
  getActiveTabId((tabId) => {
    currentTabId = tabId;
    if (tabId === null) {
      toggleButton.disabled = true;
      return;
    }
    toggleButton.disabled = false;
    sendMessage({ type: "state:get", tabId }, (response) => {
      if (response?.state) {
        state = response.state;
        const style = { ...defaultStyle, ...(state.style || {}) };
        strokeColorInput.value = style.strokeColor;
        strokeColorValue.textContent = style.strokeColor.toUpperCase();
        strokeWidthInput.value = String(style.strokeWidth);
        strokeWidthValue.textContent = String(style.strokeWidth);
        pointColorInput.value = style.pointColor;
        pointColorValue.textContent = style.pointColor.toUpperCase();
        pointSizeInput.value = String(style.pointSize);
        pointSizeValue.textContent = String(style.pointSize);
        setButtonLabel();
      }
    });
  });
}

async function patchState(patch) {
  sendMessage({ type: "state:patch", patch }, (response) => {
    if (response?.state) {
      loadState();
    }
  });
}

toggleButton.addEventListener("click", () => {
  if (!state) return;
  getActiveTabId((tabId) => {
    if (tabId === null) return;
    sendMessage(
      { type: "tab:visibility", tabId, visible: !state.visible },
      (response) => {
        if (response?.state) {
          state = response.state;
          setButtonLabel();
        }
      }
    );
  });
});

strokeColorInput.addEventListener("input", (event) => {
  strokeColorValue.textContent = event.target.value.toUpperCase();
  patchState({ style: { strokeColor: event.target.value } });
});

strokeWidthInput.addEventListener("input", (event) => {
  const value = Number(event.target.value);
  strokeWidthValue.textContent = String(value);
  patchState({ style: { strokeWidth: value } });
});

pointColorInput.addEventListener("input", (event) => {
  pointColorValue.textContent = event.target.value.toUpperCase();
  patchState({ style: { pointColor: event.target.value } });
});

pointSizeInput.addEventListener("input", (event) => {
  const value = Number(event.target.value);
  pointSizeValue.textContent = String(value);
  patchState({ style: { pointSize: value } });
});

loadState();
