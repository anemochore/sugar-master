import { ui, textureMethods } from "../i18n/index.js";
import { $, interval, time } from "./dom.js";

export function setupPlayer(requestDifference, notify) {
  const audio = $("audio"),
    seek = $("seek"),
    match = $("match"),
    loop = $("loop");
  let eqRange, eqMethod, files = {},
    gains = {},
    duration = 0,
    mode = "a",
    offset = 0,
    range = null;
  let diffKey = "",
    generation = 0,
    switching = false,
    busy = false,
    pendingTime = 0,
    resumeOnLoad = false;
  const inPreview = () => mode === "dry" || mode === "wet";
  const excerpt = () => mode === "diff" || inPreview();
  const selection = () => range;
  const mini = $("mini-player");
  const full = $("listen");
  let fullVisible = false;
  function updateMini() {
    mini.hidden = !files.a || fullVisible;
  }
  new IntersectionObserver(([entry]) => {
    fullVisible = entry.isIntersecting && entry.intersectionRatio >= .8;
    updateMini();
  }, { threshold: [.8] }).observe(full.querySelector(".player"));
  function playLabels() {
    for (const prefix of ["", "mini-"]) {
      $(prefix + "play").textContent = !audio.paused && !range ? ui.pause : ui.playAll;
      $(prefix + "play-range").textContent = !audio.paused && range ? ui.pause : ui.playRange;
    }
  }
  const now = () => switching ? pendingTime : (audio.currentTime || 0) + offset;
  const at = (value) => {
    const position = Math.max(0, Math.min(duration, value));
    pendingTime = position;
    if (!switching && audio.readyState) {
      audio.currentTime = Math.max(
        0,
        Math.min(audio.duration || duration, position - offset),
      );
    }
    show(position);
  };
  function show(position = now()) {
    seek.value = position;
    const text = time(position, 1) + " / " + time(duration);
    $("position").value = text;
    $("mini-position").value = text;
    document.querySelectorAll(".playhead").forEach((x) =>
      x.style.left = (duration ? 100 * position / duration : 0) + "%"
    );
  }
  function volume() {
    const level = +$("volume").value;
    const db = inPreview() ? 0 : mode === "a" ? gains.gainA : gains.gainB;
    audio.volume = mode === "diff"
      ? Math.min(.35, level)
      : level * (match.checked && Number.isFinite(db) ? 10 ** (db / 20) : 1);
  }
  function buttons() {
    for (const key of $("play-modes").querySelectorAll("button")) {
      key.disabled = key.dataset.mode === "a" ? !files.a : !files.b || busy;
      key.setAttribute("aria-pressed", key.dataset.mode === mode);
    }
    for (const prefix of ["", "mini-"]) {
      $(prefix + "play").disabled = !files.a || (busy && mode === "diff" && !!range);
      $(prefix + "play-range").disabled = !files.a || !range;
      $(prefix + "stop").disabled = !files.a;
    }
    loop.disabled = !range;
    playLabels();
    updateMini();
    match.disabled = inPreview() || !files.b || !gains.loudnessMatched || busy;
    $("diff-hint").hidden = mode !== "diff";
    $("play-info").textContent = {
      dry: ui.eqOriginal,
      wet: textureMethods[eqMethod],
      a: ui.originalA,
      b: ui.masterB,
      diff: match.checked && gains.loudnessMatched
        ? ui.matchedDiff
        : ui.rawDiff,
    }[mode] +
      (!inPreview() && files.b && !gains.loudnessMatched ? ui.noMatch : "");
    $("mini-mode").textContent = $("play-info").textContent;
    $("listen-range").textContent = range ? ui.listenRange(interval(range)) : "";
    $("clear-range").hidden = !range;
    volume();
    show();
  }
  function release(key) {
    if (files[key]) URL.revokeObjectURL(files[key]);
    delete files[key];
  }
  async function play() {
    try {
      await audio.play();
    } catch (e) {
      if (e.name !== "AbortError") notify(ui.playFailed(e.message));
    }
  }
  async function select(key, position = now(), resume = !audio.paused, nextRange = range) {
    const id = ++generation;
    let start = key === "dry" || key === "wet" ? nextRange.startSec : 0;
    if (key === "diff") {
      const matched = match.checked && gains.loudnessMatched;
      const cacheKey = JSON.stringify([nextRange, matched]);
      if (cacheKey !== diffKey || !files.diff) {
        audio.pause();
        let result;
        try {
          result = await requestDifference({ range: nextRange, matched });
        } catch {
          return;
        }
        if (!result || id !== generation) return;
        release("diff");
        files.diff = URL.createObjectURL(result.blob);
        diffKey = cacheKey;
      }
      start = nextRange?.startSec ?? 0;
      if (nextRange && (position < start || position >= nextRange.endSec)) {
        position = start;
      }
    }
    if (!files[key]) return;
    range = nextRange;
    pendingTime = position;
    if (
      mode === key && audio.getAttribute("src") === files[key] && !switching
    ) {
      offset = start;
      at(position);
      if (resume) play();
    } else {
      switching = true;
      resumeOnLoad = resume;
      mode = key;
      offset = start;
      audio.src = files[key];
    }
    buttons();
  }
  audio.addEventListener("loadedmetadata", () => {
    switching = false;
    seek.min = excerpt() && range ? range.startSec : 0;
    seek.max = excerpt() && range ? range.endSec : duration;
    at(pendingTime);
    if (resumeOnLoad) play();
  });
  audio.addEventListener("timeupdate", () => {
    if (switching) return;
    const portion = selection();
    if (portion && now() >= portion.endSec) {
      if (loop.checked) at(portion.startSec);
      else audio.pause();
    }
    show();
  });
  audio.addEventListener("ended", () => {
    if (loop.checked && range) {
      at(range.startSec);
      play();
    }
    show();
  });
  for (const event of ["play", "pause", "ended"]) {
    audio.addEventListener(event, playLabels);
  }
  $("play-modes").addEventListener("click", (e) => {
    if (e.target.dataset.mode) select(e.target.dataset.mode);
  });
  function togglePlayback() {
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (selection() && (now() < range.startSec || now() >= range.endSec)) {
      at(range.startSec);
    }
    if (switching) resumeOnLoad = true;
    else play();
  }
  $("play").onclick = $("mini-play").onclick = () => {
    if (range) select(inPreview() ? "a" : mode, 0, true, null);
    else togglePlayback();
  };
  $("play-range").onclick = $("mini-play-range").onclick = togglePlayback;
  $("stop").onclick = $("mini-stop").onclick = () => {
    ++generation;
    resumeOnLoad = false;
    audio.pause();
    at(range?.startSec ?? 0);
    playLabels();
  };
  seek.oninput = () => {
    const position = +seek.value;
    if (
      !excerpt() && range &&
      (position < range.startSec || position >= range.endSec)
    ) {
      range = null;
      buttons();
    }
    at(position);
  };
  $("volume").oninput = volume;
  match.onchange = () => {
    if (mode === "diff") select("diff");
    else buttons();
  };
  $("clear-range").onclick = () => {
    range = null;
    if (excerpt()) select("a");
    buttons();
  };
  return {
    original(file, meta) {
      ++generation;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      Object.keys(files).forEach(release);
      mode = "a";
      duration = meta?.durationSec ?? 0;
      gains = {};
      range = null;
      offset = 0;
      pendingTime = 0;
      switching = false;
      diffKey = "";
      if (file) {
        files.a = URL.createObjectURL(file);
        select("a", 0, false);
      }
      buttons();
    },
    result(blob, playback) {
      ++generation;
      const position = now(),
        resume = !audio.paused,
        side = excerpt() ? "b" : mode;
      release("b");
      release("diff");
      diffKey = "";
      files.b = URL.createObjectURL(blob);
      gains = playback;
      if (mode !== "a") select(side, position, resume);
      buttons();
    },
    async previewEq(corrected, method, range, prepare) {
      const key = corrected ? "wet" : "dry";
      if (!files[key] || method !== eqMethod || range.startSec !== eqRange.startSec || range.endSec !== eqRange.endSec) {
        const id = ++generation;
        audio.pause();
        const result = await prepare();
        if (!result || id !== generation) return;
        release("dry");
        release("wet");
        eqMethod = method;
        files.dry = URL.createObjectURL(result.dry);
        files.wet = URL.createObjectURL(result.wet);
        eqRange = result.range;
      }
      const portion = eqRange;
      select(key, portion.startSec, true, portion);
    },
    updateBusy(flag) {
      busy = flag;
      buttons();
    },
    seek(position) {
      if (excerpt()) select("a", position, !audio.paused, null);
      else {
        if (range && (position < range.startSec || position >= range.endSec)) {
          range = null;
          buttons();
        }
        at(position);
      }
    },
    listen(portion) {
      range = portion;
      select(excerpt() ? "a" : mode, range.startSec, true);
      buttons();
    },
    sync: show,
  };
}
