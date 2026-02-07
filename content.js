(() => {
  const defaultState = {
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

  let state = structuredClone(defaultState);
  let host = null;
  let shadow = null;
  let canvas = null;
  let ctx = null;
  let panel = null;
  let drawButton = null;
  let selectButton = null;
  let clearButton = null;
  let statusLabel = null;

  let isPanning = false;
  let lastPan = { x: 0, y: 0 };
  let dpr = window.devicePixelRatio || 1;
  let lastCanvasWidth = 0;
  let lastCanvasHeight = 0;
  let lastCanvasDpr = 0;
  let pendingResize = false;
  let lastVisible = false;
  let pendingSync = false;
  let pendingDraw = false;
  let isSpaceDown = false;
  let isSelectMode = false;

  let pointerActive = false;
  let pointerId = null;
  let pointerDown = false;
  let pointerStart = null;
  let pointerLast = null;
  let pointerMoved = false;

  let activePathId = null;
  let previewPoint = null;
  let isFreehandDrawing = false;
  let freehandPathId = null;
  let lastFreehandPoint = null;
  let lastRecordTime = 0;

  function createHost() {
    host = document.createElement("div");
    host.id = "os-root";
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";
    host.style.pointerEvents = "none";
    host.style.display = "none";

    shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      :host {
        all: initial;
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        pointer-events: none;
      }
      #os-overlay {
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
      }
      #os-canvas {
        width: 100%;
        height: 100%;
        display: block;
        touch-action: none;
      }
      #os-panel {
        position: fixed;
        top: 16px;
        left: 16px;
        min-width: 200px;
        background: rgba(20, 20, 22, 0.9);
        color: #f4f4f4;
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 10px;
        padding: 10px 12px;
        font-family: Arial, sans-serif;
        font-size: 12px;
        letter-spacing: 0.2px;
        box-shadow: 0 10px 30px rgba(0,0,0,0.35);
        display: flex;
        gap: 8px;
        align-items: center;
        pointer-events: auto;
      }
      #os-panel button {
        all: unset;
        background: #4a4a4f;
        color: #fff;
        padding: 6px 10px;
        border-radius: 6px;
        cursor: pointer;
        font-weight: 600;
        text-align: center;
      }
      #os-panel button.primary {
        background: #2d6cdf;
      }
      #os-panel button.secondary {
        background: #4a4a4f;
      }
      #os-panel button:active {
        transform: translateY(1px);
      }
      #os-panel button[disabled] {
        opacity: 0.5;
        cursor: not-allowed;
        filter: grayscale(0.4);
      }
      #os-status {
        display: none;
      }
    `;

    const overlay = document.createElement("div");
    overlay.id = "os-overlay";

    canvas = document.createElement("canvas");
    canvas.id = "os-canvas";

    panel = document.createElement("div");
    panel.id = "os-panel";

    drawButton = document.createElement("button");
    drawButton.textContent = "Draw";

    selectButton = document.createElement("button");
    selectButton.textContent = "Select";
    selectButton.className = "secondary";

    clearButton = document.createElement("button");
    clearButton.textContent = "Clear";
    clearButton.className = "secondary";

    statusLabel = document.createElement("span");
    statusLabel.id = "os-status";
    statusLabel.textContent = "Idle";

    panel.append(drawButton, selectButton, clearButton, statusLabel);
    overlay.append(canvas, panel);
    shadow.append(style, overlay);

    document.documentElement.appendChild(host);

    ctx = canvas.getContext("2d");

    bindEvents();
    scheduleResize();
  }

  function bindEvents() {
    window.addEventListener("resize", () => {
      scheduleResize();
    });

    window.addEventListener("keydown", (event) => {
      if (event.code === "Space") {
        isSpaceDown = true;
      }
      if (event.code === "Escape") {
        finishActivePath();
        previewPoint = null;
        scheduleDraw();
      }
      if (isUndoShortcut(event)) {
        event.preventDefault();
        undoLastAction();
      }
      if (isDeleteShortcut(event)) {
        event.preventDefault();
        deleteSelectedPaths();
      }
      if (isConnectShortcut(event)) {
        event.preventDefault();
        connectSelectedPaths();
      }
    });

    window.addEventListener("keyup", (event) => {
      if (event.code === "Space") {
        isSpaceDown = false;
      }
    });

    drawButton.addEventListener("click", () => {
      if (isSelectMode) {
        isSelectMode = false;
        updateState({ drawMode: true, selectedPathIds: [] });
        return;
      }
      updateState({ drawMode: !state.drawMode });
    });

    selectButton.addEventListener("click", () => {
      isSelectMode = !isSelectMode;
      if (isSelectMode) {
        updateState({ drawMode: false, selectedPathIds: [] });
      } else {
        updateState({ selectedPathIds: [] }, { localOnly: true });
        scheduleSync();
      }
      scheduleDraw();
      applyState();
    });

    clearButton.addEventListener("click", () => {
      resetLocalDrawingState();
      updateState({ paths: [], selectedPathIds: [] });
    });

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("dblclick", onDoubleClick);

    canvas.addEventListener("mousedown", onMouseDown);
    canvas.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", (event) => {
      if (state.visible && (state.drawMode || isSelectMode)) {
        event.preventDefault();
      }
    });
  }

  function resizeCanvas() {
    dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const nextWidth = Math.max(1, Math.floor(rect.width * dpr));
    const nextHeight = Math.max(1, Math.floor(rect.height * dpr));
    if (
      nextWidth === lastCanvasWidth &&
      nextHeight === lastCanvasHeight &&
      dpr === lastCanvasDpr
    ) {
      return false;
    }
    canvas.width = nextWidth;
    canvas.height = nextHeight;
    lastCanvasWidth = nextWidth;
    lastCanvasHeight = nextHeight;
    lastCanvasDpr = dpr;
    return true;
  }

  function scheduleResize() {
    if (pendingResize) return;
    pendingResize = true;
    requestAnimationFrame(() => {
      pendingResize = false;
      if (!state.visible) return;
      const resized = resizeCanvas();
      if (resized) {
        scheduleDraw();
      }
    });
  }

  function scheduleDraw() {
    if (pendingDraw) return;
    pendingDraw = true;
    requestAnimationFrame(() => {
      pendingDraw = false;
      draw();
    });
  }

  function draw() {
    if (!ctx) return;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    ctx.save();
    ctx.translate(state.camera.offsetX, state.camera.offsetY);
    ctx.scale(state.camera.scale, state.camera.scale);

    for (const path of state.paths) {
      drawPath(path, isSelectMode && state.selectedPathIds.includes(path.id));
    }

    const activePath = activePathId ? getPathById(activePathId) : null;
    if (activePath && previewPoint && !isFreehandDrawing) {
      drawPreviewSegment(activePath, previewPoint);
    }

    ctx.restore();

    if (activePath) {
      drawActivePoints(activePath);
    }

    ctx.restore();
  }

  function drawPath(path, isSelected) {
    if (!path.points.length) return;
    const strokeColor = path.color ?? state.style.strokeColor;
    const strokeWidth = path.width ?? state.style.strokeWidth;
    if (path.points.length === 1) {
      const point = path.points[0];
      ctx.save();
      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.arc(
        point.x,
        point.y,
        Math.max(2, strokeWidth) / state.camera.scale,
        0,
        Math.PI * 2
      );
      ctx.fill();
      if (isSelected) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = strokeWidth / state.camera.scale;
        ctx.setLineDash([6 / state.camera.scale, 6 / state.camera.scale]);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(path.points[0].x, path.points[0].y);
    for (let i = 1; i < path.points.length; i++) {
      ctx.lineTo(path.points[i].x, path.points[i].y);
    }
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidth / state.camera.scale;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    ctx.stroke();

    if (isSelected) {
      ctx.save();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = strokeWidth / state.camera.scale;
      ctx.setLineDash([8 / state.camera.scale, 6 / state.camera.scale]);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPreviewSegment(path, point) {
    if (!path || !point) return;
    if (!path.points.length) return;
    const last = path.points[path.points.length - 1];
    ctx.save();
    const strokeColor = path.color ?? state.style.strokeColor;
    const strokeWidth = path.width ?? state.style.strokeWidth;
    ctx.strokeStyle = state.style.previewColor || strokeColor;
    ctx.lineWidth = strokeWidth / state.camera.scale;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash([6 / state.camera.scale, 6 / state.camera.scale]);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    ctx.restore();
  }

  function drawActivePoints(path) {
    if (!path || !path.points.length) return;
    ctx.save();
    const radius = Math.max(2, state.style.pointSize || 5);
    const lineColor = path.color ?? state.style.strokeColor;
    for (let i = 0; i < path.points.length; i++) {
      const screen = worldToScreen(path.points[i]);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? lineColor : state.style.pointColor;
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    }
    if (previewPoint) {
      const screen = worldToScreen(previewPoint);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = state.style.previewColor || lineColor;
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function onPointerDown(event) {
    if (!state.visible || !state.drawMode) return;
    pointerActive = true;
    pointerId = event.pointerId;
    handlePointerDown(event);
  }

  function onPointerMove(event) {
    if (!state.visible || !state.drawMode) return;
    if (pointerId !== null && event.pointerId !== pointerId) return;
    handlePointerMove(event);
  }

  function onPointerUp(event) {
    if (!state.visible || !state.drawMode) return;
    if (pointerId !== null && event.pointerId !== pointerId) return;
    handlePointerUp(event);
    pointerActive = false;
    pointerId = null;
  }

  function onMouseDown(event) {
    if (pointerActive) return;
    handlePointerDown(event);
  }

  function onMouseMove(event) {
    if (pointerActive) return;
    handlePointerMove(event);
  }

  function onMouseUp(event) {
    if (pointerActive) return;
    handlePointerUp(event);
  }

  function onDoubleClick(event) {
    if (!state.visible || !state.drawMode) return;
    if (event.button !== 0) return;
    if (activePathId) {
      finishActivePath();
      scheduleDraw();
    }
  }

  function handlePointerDown(event) {
    if (!state.visible || (!state.drawMode && !isSelectMode)) return;

    if (event.button === 1) {
      event.preventDefault();
      startPan(event.clientX, event.clientY);
      return;
    }

    if (event.button === 2) {
      if (isSelectMode) {
        event.preventDefault();
        handleSelectionToggle(event.clientX, event.clientY, event);
      }
      return;
    }

    if (event.button !== 0) return;

    event.preventDefault();
    if (isSpaceDown || event.shiftKey) {
      startPan(event.clientX, event.clientY);
      return;
    }

    if (isSelectMode) {
      handleSelectionToggle(event.clientX, event.clientY, event);
      return;
    }

    if (!state.drawMode) {
      return;
    }

    pointerDown = true;
    pointerStart = { x: event.clientX, y: event.clientY };
    pointerLast = { x: event.clientX, y: event.clientY };
    pointerMoved = false;

    if (activePathId) {
      previewPoint = screenToWorld(event.clientX, event.clientY);
      scheduleDraw();
    }
  }

  function handlePointerMove(event) {
    if (!state.visible || (!state.drawMode && !isSelectMode)) return;

    const current = { x: event.clientX, y: event.clientY };

    if (isPanning) {
      const dx = current.x - lastPan.x;
      const dy = current.y - lastPan.y;
      lastPan = current;
      state.camera.offsetX += dx;
      state.camera.offsetY += dy;
      updateState({ camera: state.camera }, { localOnly: true });
      scheduleSync();
      scheduleDraw();
      return;
    }

    if (pointerDown && state.drawMode && !isSelectMode) {
      pointerLast = current;
      const dx = current.x - pointerStart.x;
      const dy = current.y - pointerStart.y;
      if (!pointerMoved && Math.sqrt(dx * dx + dy * dy) > 4) {
        pointerMoved = true;
      }

      if (pointerMoved && !activePathId) {
        if (!isFreehandDrawing) {
          startFreehand(pointerStart.x, pointerStart.y);
        }
        if (isFreehandDrawing) {
          addFreehandPoint(current.x, current.y);
        }
      }

      if (activePathId && !isFreehandDrawing) {
        previewPoint = screenToWorld(current.x, current.y);
        scheduleDraw();
      }
      return;
    }

    if (activePathId && !isFreehandDrawing && state.drawMode && !isSelectMode) {
      previewPoint = screenToWorld(current.x, current.y);
      scheduleDraw();
    }
  }

  function handlePointerUp(event) {
    if (!state.visible || (!state.drawMode && !isSelectMode)) return;

    if (isPanning && (event.button === 1 || event.button === 0)) {
      isPanning = false;
      scheduleSync(true);
      return;
    }

    if (event.button === 0) {
      if (isFreehandDrawing) {
        finishFreehand();
        scheduleSync(true);
      } else if (pointerDown && !pointerMoved && state.drawMode && !isSelectMode) {
        addClickPoint(event.clientX, event.clientY);
      }
    }

    pointerDown = false;
    pointerMoved = false;
  }

  function handleSelectionToggle(clientX, clientY, event) {
    const selection = hitTest(clientX, clientY);
    if (!selection) {
      if (state.selectedPathIds.length > 0) {
        updateState({ selectedPathIds: [] }, { localOnly: true });
        scheduleSync();
        scheduleDraw();
      }
      return;
    }

    const selected = new Set(state.selectedPathIds);
    if (selected.has(selection)) {
      selected.delete(selection);
    } else {
      selected.add(selection);
    }

    updateState({ selectedPathIds: Array.from(selected) }, { localOnly: true });
    scheduleSync();
    scheduleDraw();
  }

  function isUndoShortcut(event) {
    if (!state.visible || !state.drawMode) return false;
    if (event.defaultPrevented) return false;
    if (event.target && isEditableTarget(event.target)) return false;
    const key = event.key?.toLowerCase();
    if (key !== "z") return false;
    if (event.shiftKey) return false;
    return (event.metaKey || event.ctrlKey) && !event.altKey;
  }

  function isDeleteShortcut(event) {
    if (!state.visible || !isSelectMode) return false;
    if (event.defaultPrevented) return false;
    if (event.target && isEditableTarget(event.target)) return false;
    if (!state.selectedPathIds.length) return false;
    return event.key === "Delete" || event.key === "Backspace";
  }

  function isConnectShortcut(event) {
    if (!state.visible || !isSelectMode) return false;
    if (event.defaultPrevented) return false;
    if (event.repeat) return false;
    if (event.target && isEditableTarget(event.target)) return false;
    const key = event.key?.toLowerCase();
    if (key !== "c") return false;
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    return state.selectedPathIds.length === 2;
  }

  function isEditableTarget(target) {
    if (!target) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName?.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select";
  }

  function undoLastAction() {
    if (!state.paths.length) return;

    let path = activePathId ? getPathById(activePathId) : null;
    if (path && path.points.length > 0) {
      path.points.pop();
      if (path.points.length === 0) {
        state.paths = state.paths.filter((item) => item.id !== path.id);
        if (activePathId === path.id) {
          activePathId = null;
          previewPoint = null;
        }
        if (state.selectedPathIds.includes(path.id)) {
          state.selectedPathIds = state.selectedPathIds.filter((id) => id !== path.id);
        }
      }
    } else {
      const removed = state.paths[state.paths.length - 1];
      state.paths = state.paths.slice(0, -1);
      if (removed) {
        if (activePathId === removed.id) {
          activePathId = null;
          previewPoint = null;
        }
        if (state.selectedPathIds.includes(removed.id)) {
          state.selectedPathIds = state.selectedPathIds.filter((id) => id !== removed.id);
        }
      }
    }

    updateState({ paths: state.paths, selectedPathIds: state.selectedPathIds }, { localOnly: true });
    scheduleSync();
    scheduleDraw();
  }

  function deleteSelectedPaths() {
    if (!state.selectedPathIds.length) return;
    const selected = new Set(state.selectedPathIds);
    state.paths = state.paths.filter((path) => !selected.has(path.id));
    state.selectedPathIds = [];
    updateState({ paths: state.paths, selectedPathIds: [] }, { localOnly: true });
    scheduleSync();
    scheduleDraw();
  }

  function connectSelectedPaths() {
    if (state.selectedPathIds.length !== 2) return;
    const [idA, idB] = state.selectedPathIds;
    const pathA = getPathById(idA);
    const pathB = getPathById(idB);
    if (!pathA || !pathB) return;

    const endpoints = chooseConnectionEndpoints(pathA, pathB);
    if (!endpoints) return;

    const points = buildRoadConnection(
      endpoints.start.point,
      endpoints.start.tangent,
      endpoints.end.point,
      endpoints.end.tangent
    );

    if (!points || points.length < 2) return;

    const newPath = createPath();
    newPath.points = points;
    updateState({ paths: state.paths }, { localOnly: true });
    scheduleSync();
    scheduleDraw();
  }

  function chooseConnectionEndpoints(pathA, pathB) {
    const endsA = getPathEndpoints(pathA);
    const endsB = getPathEndpoints(pathB);
    if (!endsA.length || !endsB.length) return null;

    let best = null;
    for (const a of endsA) {
      for (const b of endsB) {
        const dist = distance(a.point, b.point);
        if (!best || dist < best.dist) {
          best = { dist, start: a, end: b };
        }
      }
    }
    return best;
  }

  function getPathEndpoints(path) {
    const points = path.points || [];
    if (points.length < 2) return [];
    const start = points[0];
    const next = points[1];
    const end = points[points.length - 1];
    const prev = points[points.length - 2];
    return [
      {
        point: start,
        tangent: normalizeVector(subtract(next, start))
      },
      {
        point: end,
        tangent: normalizeVector(subtract(end, prev))
      }
    ];
  }

  function buildRoadConnection(p0, t0, p1, t1) {
    const angle = signedAngleBetween(t0, t1);
    const turnAngle = Math.abs(angle);
    if (!Number.isFinite(turnAngle) || turnAngle < 0.12) {
      return [p0, p1];
    }

    const turnSign = angle >= 0 ? 1 : -1;
    const distanceBetween = distance(p0, p1);
    let radius = clamp(distanceBetween * 0.6, 40, 800);
    const baseStep = clamp(distanceBetween / 90, 2, 6);

    let center = null;
    let startSpiral = null;
    let endSpiral = null;
    let startWorld = null;
    let endWorld = null;
    let angle0 = Math.atan2(t0.y, t0.x);
    let angle1 = Math.atan2(t1.y, t1.x);
    let sampleStep = baseStep;

    for (let iter = 0; iter < 4; iter++) {
      const deltaTarget = clamp(turnAngle * 0.25, 0.05, turnAngle * 0.45);
      let spiralLength = clamp(2 * radius * deltaTarget, 12, distanceBetween * 0.45);
      if (spiralLength < 6) spiralLength = 0;

      startSpiral = generateSpiral(spiralLength, 0, turnSign * (1 / radius), sampleStep);
      endSpiral = generateSpiral(spiralLength, 0, -turnSign * (1 / radius), sampleStep);

      const startEnd = add(p0, rotatePoint(startSpiral.end, angle0));
      const endEnd = add(p1, rotatePoint(endSpiral.end, angle1 + Math.PI));

      const t0Circle = rotatePoint(t0, startSpiral.headingEnd);
      const t1Circle = rotatePoint(t1, endSpiral.headingEnd);
      const normal0 = turnSign > 0 ? leftNormal(t0Circle) : rightNormal(t0Circle);
      const normal1 = turnSign > 0 ? leftNormal(t1Circle) : rightNormal(t1Circle);

      const intersect = lineIntersection(startEnd, normal0, endEnd, normal1);
      if (!intersect) break;

      const nextRadius = distance(intersect.point, startEnd);
      if (!Number.isFinite(nextRadius) || nextRadius < 12) break;

      center = intersect.point;
      if (Math.abs(nextRadius - radius) / radius < 0.08) {
        radius = nextRadius;
        break;
      }
      radius = clamp(nextRadius, 20, 1200);
    }

    if (!center || !startSpiral || !endSpiral) {
      return [p0, p1];
    }

    startWorld = startSpiral.points.map((pt) => add(p0, rotatePoint(pt, angle0)));
    const endWorldBack = endSpiral.points.map((pt) =>
      add(p1, rotatePoint(pt, angle1 + Math.PI))
    );
    endWorld = endWorldBack.slice().reverse();

    const arcStart = startWorld[startWorld.length - 1];
    const arcEnd = endWorld[0];
    const arcStartAngle = Math.atan2(arcStart.y - center.y, arcStart.x - center.x);
    const arcEndAngle = Math.atan2(arcEnd.y - center.y, arcEnd.x - center.x);
    const arcPoints = sampleArc(center, radius, arcStartAngle, arcEndAngle, turnSign, sampleStep);

    const curvePoints = [];
    curvePoints.push(...startWorld);
    for (let i = 1; i < arcPoints.length - 1; i++) {
      curvePoints.push(arcPoints[i]);
    }
    for (let i = 1; i < endWorld.length; i++) {
      curvePoints.push(endWorld[i]);
    }

    return curvePoints;
  }

  function generateSpiral(length, k0, k1, step) {
    const points = [{ x: 0, y: 0 }];
    if (length <= 0) {
      return { points, end: { x: 0, y: 0 }, headingEnd: 0 };
    }
    const steps = Math.max(2, Math.ceil(length / step));
    const ds = length / steps;
    let theta = 0;
    let x = 0;
    let y = 0;
    for (let i = 1; i <= steps; i++) {
      const s = i * ds;
      const k = k0 + (k1 - k0) * (s / length);
      theta += k * ds;
      x += Math.cos(theta) * ds;
      y += Math.sin(theta) * ds;
      points.push({ x, y });
    }
    return { points, end: { x, y }, headingEnd: theta };
  }

  function sampleArc(center, radius, startAngle, endAngle, turnSign, step) {
    let delta = endAngle - startAngle;
    if (turnSign > 0 && delta < 0) delta += Math.PI * 2;
    if (turnSign < 0 && delta > 0) delta -= Math.PI * 2;
    const arcLength = Math.abs(delta) * radius;
    const count = Math.max(2, Math.ceil(arcLength / step));
    const points = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const angle = startAngle + delta * t;
      points.push(pointOnCircle(center, radius, angle));
    }
    return points;
  }

  function smoothPolyline(points, iterations = 1) {
    if (!points || points.length < 3 || iterations <= 0) return points || [];
    let current = points;
    for (let iter = 0; iter < iterations; iter++) {
      const next = [current[0]];
      for (let i = 0; i < current.length - 1; i++) {
        const p0 = current[i];
        const p1 = current[i + 1];
        const q = {
          x: 0.75 * p0.x + 0.25 * p1.x,
          y: 0.75 * p0.y + 0.25 * p1.y
        };
        const r = {
          x: 0.25 * p0.x + 0.75 * p1.x,
          y: 0.25 * p0.y + 0.75 * p1.y
        };
        next.push(q, r);
      }
      next.push(current[current.length - 1]);
      current = next;
    }
    return current;
  }

  function pointOnCircle(center, radius, angle) {
    return {
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius
    };
  }

  function signedAngleBetween(a, b) {
    const crossValue = cross(a, b);
    const dotValue = dot(a, b);
    return Math.atan2(crossValue, dotValue);
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y;
  }

  function cross(a, b) {
    return a.x * b.y - a.y * b.x;
  }

  function normalizeVector(vec) {
    const len = Math.hypot(vec.x, vec.y);
    if (len === 0) return { x: 1, y: 0 };
    return { x: vec.x / len, y: vec.y / len };
  }

  function subtract(a, b) {
    return { x: a.x - b.x, y: a.y - b.y };
  }

  function add(a, b) {
    return { x: a.x + b.x, y: a.y + b.y };
  }

  function scale(vec, scalar) {
    return { x: vec.x * scalar, y: vec.y * scalar };
  }

  function leftNormal(vec) {
    return { x: -vec.y, y: vec.x };
  }

  function rightNormal(vec) {
    return { x: vec.y, y: -vec.x };
  }

  function rotatePoint(point, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      x: point.x * cos - point.y * sin,
      y: point.x * sin + point.y * cos
    };
  }

  function lineIntersection(p, r, q, s) {
    const rxs = cross(r, s);
    if (Math.abs(rxs) < 1e-6) return null;
    const qp = subtract(q, p);
    const t = cross(qp, s) / rxs;
    const u = cross(qp, r) / rxs;
    return { point: add(p, scale(r, t)), t, u };
  }

  function startPan(x, y) {
    isPanning = true;
    lastPan = { x, y };
  }

  function startFreehand(x, y) {
    isFreehandDrawing = true;
    const path = createPath();
    freehandPathId = path.id;
    previewPoint = null;
    lastFreehandPoint = null;
    lastRecordTime = 0;
    addPointToPath(path, screenToWorld(x, y));
  }

  function finishFreehand() {
    isFreehandDrawing = false;
    freehandPathId = null;
    lastFreehandPoint = null;
    lastRecordTime = 0;
  }

  function addFreehandPoint(clientX, clientY) {
    const path = getPathById(freehandPathId);
    if (!path) return;
    const point = screenToWorld(clientX, clientY);
    const now = Date.now();
    if (lastFreehandPoint) {
      const dist = distance(point, lastFreehandPoint);
      if (dist < 0.5 && now - lastRecordTime < 10) {
        return;
      }
    }
    lastFreehandPoint = point;
    lastRecordTime = now;
    addPointToPath(path, point);
  }

  function addClickPoint(clientX, clientY) {
    const path = ensureActivePath();
    const point = screenToWorld(clientX, clientY);
    const last = path.points[path.points.length - 1];
    if (last && distance(point, last) < 0.01) {
      return;
    }
    addPointToPath(path, point);
  }

  function addPointToPath(path, point) {
    path.points.push(point);
    updateState({ paths: state.paths }, { localOnly: true });
    scheduleSync();
    scheduleDraw();
  }

  function ensureActivePath() {
    if (activePathId) {
      const existing = getPathById(activePathId);
      if (existing) return existing;
    }
    const created = createPath();
    activePathId = created.id;
    previewPoint = null;
    return created;
  }

  function finishActivePath() {
    activePathId = null;
    previewPoint = null;
  }

  function createPath() {
    const path = {
      id: createId(),
      color: state.style.strokeColor,
      width: state.style.strokeWidth,
      points: []
    };
    state.paths = [...state.paths, path];
    return path;
  }

  function getPathById(pathId) {
    if (!pathId) return null;
    return state.paths.find((path) => path.id === pathId) || null;
  }

  function onWheel(event) {
    if (!state.visible || !state.drawMode) return;
    event.preventDefault();

    const zoomIntensity = 0.0015;
    const delta = -event.deltaY * zoomIntensity;
    const scaleFactor = Math.exp(delta);
    const nextScale = clamp(state.camera.scale * scaleFactor, 0.2, 8);

    const mouse = { x: event.clientX, y: event.clientY };
    const worldBefore = screenToWorld(mouse.x, mouse.y);

    state.camera.scale = nextScale;

    const worldAfter = screenToWorld(mouse.x, mouse.y);
    const dx = (worldAfter.x - worldBefore.x) * state.camera.scale;
    const dy = (worldAfter.y - worldBefore.y) * state.camera.scale;

    state.camera.offsetX += dx;
    state.camera.offsetY += dy;

    updateState({ camera: state.camera }, { localOnly: true });
    scheduleSync();
    scheduleDraw();
  }

  function hitTest(clientX, clientY) {
    const tolerance = 6;
    const screenPoint = { x: clientX, y: clientY };

    let bestId = null;
    let bestDistance = Infinity;

    for (const path of state.paths) {
      const distance = distanceToPath(screenPoint, path);
      if (distance < bestDistance && distance <= tolerance) {
        bestDistance = distance;
        bestId = path.id;
      }
    }

    return bestId;
  }

  function distanceToPath(screenPoint, path) {
    if (path.points.length === 1) {
      const point = worldToScreen(path.points[0]);
      return distance(screenPoint, point);
    }
    if (path.points.length < 2) return Infinity;

    let min = Infinity;
    for (let i = 1; i < path.points.length; i++) {
      const a = worldToScreen(path.points[i - 1]);
      const b = worldToScreen(path.points[i]);
      const d = distanceToSegment(screenPoint, a, b);
      min = Math.min(min, d);
    }
    return min;
  }

  function distanceToSegment(p, a, b) {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const apx = p.x - a.x;
    const apy = p.y - a.y;
    const abLenSq = abx * abx + aby * aby;
    if (abLenSq === 0) return distance(p, a);
    let t = (apx * abx + apy * aby) / abLenSq;
    t = clamp(t, 0, 1);
    const closest = { x: a.x + abx * t, y: a.y + aby * t };
    return distance(p, closest);
  }

  function distance(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function worldToScreen(point) {
    return {
      x: point.x * state.camera.scale + state.camera.offsetX,
      y: point.y * state.camera.scale + state.camera.offsetY
    };
  }

  function screenToWorld(x, y) {
    return {
      x: (x - state.camera.offsetX) / state.camera.scale,
      y: (y - state.camera.offsetY) / state.camera.scale
    };
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function createId() {
    return `path_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }

  function sendMessage(message, callback) {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        if (callback) callback(null);
        return;
      }
      if (callback) callback(response);
    });
  }

  function scheduleSync(force = false) {
    if (force) {
      syncState();
      return;
    }

    if (pendingSync) return;
    pendingSync = true;
    setTimeout(() => {
      pendingSync = false;
      syncState();
    }, 30);
  }

  function syncState() {
    sendMessage({ type: "state:patch", patch: state });
  }

  function updateState(patch, options = {}) {
    state = {
      ...state,
      ...patch,
      style: patch.style ? { ...state.style, ...patch.style } : state.style,
      camera: patch.camera ? { ...state.camera, ...patch.camera } : state.camera
    };

    if (!options.localOnly) {
      syncState();
    }

    applyState();
  }

  function normalizeIncomingState(incoming) {
    const normalized = {
      ...defaultState,
      ...(incoming || {}),
      style: { ...defaultState.style, ...((incoming && incoming.style) || {}) },
      camera: { ...defaultState.camera, ...((incoming && incoming.camera) || {}) }
    };

    if (Array.isArray(incoming?.selectedPathIds)) {
      normalized.selectedPathIds = incoming.selectedPathIds;
    } else if (incoming?.selectedPathId) {
      normalized.selectedPathIds = [incoming.selectedPathId];
    } else {
      normalized.selectedPathIds = [];
    }

    return normalized;
  }

  function resetTransientState() {
    pointerActive = false;
    pointerId = null;
    pointerDown = false;
    pointerMoved = false;
    isPanning = false;
    isFreehandDrawing = false;
    freehandPathId = null;
    lastFreehandPoint = null;
    lastRecordTime = 0;
    previewPoint = null;
    if (!state.visible) {
      isSelectMode = false;
    }
  }

  function resetLocalDrawingState() {
    resetTransientState();
    activePathId = null;
  }

  function applyState() {
    host.style.display = state.visible ? "block" : "none";
    canvas.style.pointerEvents =
      state.visible && (state.drawMode || isSelectMode) ? "auto" : "none";
    panel.style.display = state.visible ? "flex" : "none";
    drawButton.textContent = state.drawMode && !isSelectMode ? "Drawing" : "Draw";
    drawButton.className = state.drawMode && !isSelectMode ? "primary" : "secondary";
    selectButton.textContent = isSelectMode ? "Selecting" : "Select";
    selectButton.className = isSelectMode ? "primary" : "secondary";
    statusLabel.textContent = isSelectMode
      ? "Select mode"
      : state.drawMode
      ? "Draw mode"
      : "View mode";

    if (!state.visible || !state.drawMode) {
      resetTransientState();
    }


    if (activePathId && !state.paths.some((path) => path.id === activePathId)) {
      activePathId = null;
      previewPoint = null;
    }

    if (freehandPathId && !state.paths.some((path) => path.id === freehandPathId)) {
      freehandPathId = null;
      isFreehandDrawing = false;
    }

    if (state.visible && !lastVisible) {
      scheduleResize();
    }
    lastVisible = state.visible;
    scheduleDraw();
  }

  function requestState() {
    sendMessage({ type: "state:get" }, (response) => {
      if (response?.state) {
        state = normalizeIncomingState(response.state);
        applyState();
      }
    });
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "state:update" && message.state) {
      state = normalizeIncomingState(message.state);
      applyState();
    }
  });

  createHost();
  requestState();
})();
