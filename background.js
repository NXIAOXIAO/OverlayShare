const DEFAULT_STATE = {
  visible: false,
  drawMode: false,
  style: {
    strokeColor: "#3b82f6",
    strokeWidth: 3,
    pointColor: "#f8fafc",
    pointSize: 5,
    previewColor: "#f59e0b"
  },
  camera: {
    offsetX: 0,
    offsetY: 0,
    scale: 1
  },
  paths: [],
  selectedPathIds: []
};

let state = null;
const tabVisibility = new Map();

function getTabVisible(tabId) {
  if (typeof tabId !== "number") return false;
  return tabVisibility.get(tabId) ?? false;
}

function buildStateForTab(tabId) {
  return {
    ...state,
    visible: getTabVisible(tabId)
  };
}

function normalizeState(raw) {
  const normalized = {
    ...DEFAULT_STATE,
    ...(raw || {}),
    style: { ...DEFAULT_STATE.style, ...((raw && raw.style) || {}) },
    camera: { ...DEFAULT_STATE.camera, ...((raw && raw.camera) || {}) }
  };

  if (Array.isArray(raw?.selectedPathIds)) {
    normalized.selectedPathIds = raw.selectedPathIds;
  } else if (raw?.selectedPathId) {
    normalized.selectedPathIds = [raw.selectedPathId];
  } else {
    normalized.selectedPathIds = [];
  }

  return normalized;
}

async function loadState() {
  const stored = await chrome.storage.local.get(["overlayState"]);
  if (stored && stored.overlayState) {
    state = normalizeState(stored.overlayState);
  } else {
    state = structuredClone(DEFAULT_STATE);
    await chrome.storage.local.set({ overlayState: state });
  }
}

function mergeState(patch) {
  const { visible, ...safePatch } = patch || {};
  state = {
    ...state,
    ...safePatch,
    style: safePatch.style ? { ...state.style, ...safePatch.style } : state.style,
    camera: safePatch.camera ? { ...state.camera, ...safePatch.camera } : state.camera
  };

  if (safePatch.style && (safePatch.style.strokeColor || safePatch.style.strokeWidth)) {
    const strokeColor = safePatch.style.strokeColor ?? state.style.strokeColor;
    const strokeWidth = safePatch.style.strokeWidth ?? state.style.strokeWidth;
    state.paths = state.paths.map((path) => ({
      ...path,
      color: strokeColor,
      width: strokeWidth
    }));
  }
}

function sendStateToTab(tabId) {
  if (typeof tabId !== "number") return;
  chrome.tabs.sendMessage(tabId, { type: "state:update", state: buildStateForTab(tabId) }, () => {
    void chrome.runtime.lastError;
  });
}

async function broadcastState() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id) continue;
    sendStateToTab(tab.id);
  }
}

async function persistAndBroadcast() {
  await chrome.storage.local.set({ overlayState: state });
  await broadcastState();
}

chrome.runtime.onInstalled.addListener(async () => {
  await loadState();
});

chrome.runtime.onStartup.addListener(async () => {
  await loadState();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!state) {
      await loadState();
    }

    if (message?.type === "state:get") {
      const tabId = typeof message.tabId === "number" ? message.tabId : sender?.tab?.id;
      sendResponse({ state: buildStateForTab(tabId) });
      return;
    }

    if (message?.type === "state:patch") {
      mergeState(message.patch || {});
      await persistAndBroadcast();
      sendResponse({ ok: true, state });
      return;
    }

    if (message?.type === "tab:visibility") {
      const tabId = message.tabId;
      if (typeof tabId !== "number") {
        sendResponse({ ok: false, error: "invalid tab id" });
        return;
      }
      tabVisibility.set(tabId, Boolean(message.visible));
      sendStateToTab(tabId);
      sendResponse({ ok: true, state: buildStateForTab(tabId) });
      return;
    }

    if (message?.type === "state:set") {
      state = normalizeState(message.state);
      await persistAndBroadcast();
      sendResponse({ ok: true, state });
      return;
    }

    sendResponse({ ok: false, error: "unknown message" });
  })();

  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabVisibility.delete(tabId);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.overlayState) return;
  const next = changes.overlayState.newValue;
  state = normalizeState(next);
  broadcastState();
});
