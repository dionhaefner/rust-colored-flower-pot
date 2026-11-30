import {
  Client,
  LatestRequest,
  createState,
  encodeState,
  restoreState,
  temporalValues,
  selectTime,
  inspectImage,
} from "./sdk/index.js";
import { leafletLayer } from "./sdk/integrations.js";
import { connectService, serviceUrl } from "./viewer-connection.js";

const $ = (id) => document.getElementById(id);
const loopback = (hostname) =>
  /^(?:(?:.+\.)?localhost\.?|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(hostname);
const hosted = !document.body.dataset.service;
const demo = document.body.dataset.demo === "true";
const pageUrl = new URL(location.href);
let client, serverUrl, canShare;
const map = L.map("map", {
  zoomControl: false,
  zoomSnap: 0.25,
  fadeAnimation: false,
}).setView([0, 0], 2);
L.control.zoom({ position: "topright" }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);
const rendering = new LatestRequest(),
  inspection = new LatestRequest(),
  restoring = new LatestRequest(),
  channelRequest = new LatestRequest();
const mobile = matchMedia("(max-width: 700px)");
const channelKeys = ["r", "g", "b"];
const expressionKeys = ["v1", "v2", "v3", "v4", "v5"];
let discovery,
  selected,
  metadata,
  layerMetadata,
  appliedExpression,
  active,
  tiles,
  pendingTiles,
  nativeIds,
  nativeBlob,
  nativeUrl,
  rasterCredit,
  marker;
const channelMetadata = new Map();
let sourceRevision =
    pageUrl.searchParams.get("source-revision") ||
    document.body.dataset.sourceRevision,
  generation = 0,
  timer,
  noticeTimer,
  shown = 30,
  loadingSelection = false,
  loadingChannels = false,
  inspecting = false;
const number = (value) =>
  Number.isFinite(value)
    ? new Intl.NumberFormat(undefined, { maximumSignificantDigits: 7 }).format(
        value,
      )
    : "—";
const coordinate = (point) => ({
  longitude: ((((point.lng + 180) % 360) + 360) % 360) - 180,
  latitude: point.lat,
});

function status(
  message,
  { error = false, loading = false, transient = false } = {},
) {
  clearTimeout(noticeTimer);
  $("status").textContent = message;
  $("notice").hidden = false;
  $("notice").dataset.error = error;
  $("notice").dataset.loading = loading;
  $("retry").hidden = !error;
  if (transient)
    noticeTimer = setTimeout(() => {
      $("notice").hidden = true;
    }, 3500);
}
function fail(error) {
  if (error.name === "AbortError") return;
  const message =
    error.detail?.message ||
    error.message ||
    "The request could not be completed.";
  status(`Could not load this view. ${message}`, { error: true });
  $("workspace").setAttribute("aria-busy", "false");
}
function options(select, values, chosen) {
  select.replaceChildren(
    ...values.map((value) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      return option;
    }),
  );
  if (values.includes(chosen)) select.value = chosen;
}
function visualPicker(id, onChange) {
  const control = $(id);
  const summary = control.querySelector("summary");
  const label = summary.firstElementChild;
  const rows = control.querySelector(".picker-options");
  let value = "";
  function select(chosen) {
    value = chosen;
    for (const row of rows.children) {
      const current = row.dataset.value === value;
      row.setAttribute("aria-pressed", String(current));
      if (current) label.textContent = row.dataset.label;
    }
  }
  control.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && control.open) {
      event.preventDefault();
      event.stopPropagation();
      control.open = false;
      summary.focus();
    }
    if (
      !control.open ||
      !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
    )
      return;
    event.preventDefault();
    const buttons = [...rows.children];
    const index = buttons.indexOf(document.activeElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : index < 0
            ? buttons.indexOf(rows.querySelector('[aria-pressed="true"]'))
            : index + (event.key === "ArrowDown" ? 1 : -1);
    buttons[Math.max(0, Math.min(next, buttons.length - 1))]?.focus();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!control.contains(event.target)) control.open = false;
  });
  control.addEventListener("toggle", () => {
    if (control.open && mobile.matches)
      control.scrollIntoView({ block: "nearest" });
  });
  return {
    get value() {
      return value;
    },
    select,
    set(items, chosen) {
      rows.replaceChildren(
        ...items.map(({ value, label, preview }) => {
          const row = document.createElement("button");
          row.type = "button";
          row.dataset.value = value;
          row.dataset.label = label;
          const text = document.createElement("span");
          text.textContent = label;
          if (preview) row.append(preview);
          row.append(text);
          row.onclick = () => {
            select(value);
            control.open = false;
            summary.focus();
            onChange(value);
          };
          return row;
        }),
      );
      select(chosen);
    },
  };
}
const scenePicker = visualPicker("demo-scene", (scene) => {
  selectDemoScene(scene);
  if (mobile.matches) {
    panel(false);
    $("panel-toggle").focus();
  }
});
const palettePicker = visualPicker("colormap", () => apply());
let demoScenes = {};
const sceneDefaults = demo
  ? fetch(new URL("./scenes.json", import.meta.url))
      .then((response) => (response.ok ? response.json() : {}))
      .catch(() => ({}))
  : Promise.resolve({});
const bundledPalettes = new URL("./palette-previews.json", import.meta.url);
const palettePreviews = fetch(bundledPalettes)
  .then((response) => (response.ok ? response.json() : {}))
  .catch(() => ({}));
function panel(open) {
  $("panel").dataset.open = open;
  document.body.dataset.panelOpen = mobile.matches && open;
  $("panel-toggle").setAttribute("aria-expanded", String(open));
  $("panel-content").inert = mobile.matches && !open;
}
function tab(name, open = true) {
  for (const key of ["layers", "style", "details"]) {
    $("tab-" + key).setAttribute("aria-selected", String(name === key));
    $("tab-" + key).tabIndex = name === key ? 0 : -1;
    $("pane-" + key).hidden = name !== key;
  }
  $("panel-content").scrollTop = 0;
  if (mobile.matches && open) panel(true);
}
for (const name of ["layers", "style", "details"]) {
  $("tab-" + name).onclick = () => tab(name);
  $("tab-" + name).onkeydown = (event) => {
    const tabs = ["layers", "style", "details"],
      index = tabs.indexOf(name);
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? 2
          : (index + (event.key === "ArrowRight" ? 1 : 2)) % 3;
    tab(tabs[next]);
    $("tab-" + tabs[next]).focus();
  };
}
$("panel-toggle").onclick = () => panel($("panel").dataset.open !== "true");
mobile.addEventListener("change", () => {
  panel(false);
  map.invalidateSize();
  fit();
});
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    mobile.matches &&
    !document.querySelector("dialog[open]")
  ) {
    panel(false);
    $("panel-toggle").focus();
  }
});

function layers() {
  return nativeIds
    ? nativeIds.map((id) => ({ id, title: id, keys: [id] }))
    : discovery?.layers || [];
}
function listLayers() {
  const focused = document.activeElement?.dataset.layerId;
  const terms = $("layer-search")
    .value.trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const scene = demo ? scenePicker.value : "";
  const found = layers().filter(
    (layer) =>
      (!scene || layer.keys[0] === scene) &&
      terms.every((term) => layer.title.toLocaleLowerCase().includes(term)),
  );
  $("search-summary").textContent = terms.length
    ? `${found.length} matching ${found.length === 1 ? "layer" : "layers"}`
    : "";
  $("no-results").hidden = found.length > 0 || !terms.length;
  $("more-layers").hidden = found.length <= shown;
  $("layer-list").replaceChildren(
    ...found.slice(0, shown).map((layer) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.layerId = layer.id;
      button.className = "layer-row";
      button.setAttribute("aria-label", layer.title);
      const displayed =
        layer.id === selected?.id &&
        (nativeIds || $("mode").value === "singleband");
      button.setAttribute("aria-pressed", String(!!displayed));
      const glyph = document.createElement("span");
      glyph.className = "layer-glyph";
      glyph.setAttribute("aria-hidden", "true");
      glyph.innerHTML = '<svg><use href="#i-layers" /></svg>';
      if (scene) {
        const colormap =
          demoScenes[scene]?.band === layer.keys.at(-1)
            ? demoScenes[scene].colormap
            : undefined;
        glyph.append(previewImage(layerPreview(layer, colormap)));
      }
      const label = document.createElement("span");
      label.className = "layer-label";
      const name = document.createElement("span");
      name.className = "layer-name";
      name.textContent = layer.keys.at(-1);
      const context = document.createElement("span");
      context.className = "layer-context";
      context.textContent = scene ? "" : layer.keys.slice(0, -1).join(" / ");
      context.hidden = !context.textContent;
      label.append(name, context);
      button.append(glyph, label);
      if (displayed) {
        const check = document.createElement("span");
        check.className = "layer-check";
        check.textContent = "✓";
        check.setAttribute("aria-hidden", "true");
        button.append(check);
      }
      button.onclick = () => {
        choose(layer);
        if (mobile.matches) panel(false);
      };
      return button;
    }),
  );
  if (focused)
    [...$("layer-list").children]
      .find((row) => row.dataset.layerId === focused)
      ?.focus({ preventScroll: true });
}
$("layer-search").oninput = () => {
  shown = 30;
  listLayers();
};
$("more-layers").onclick = () => {
  shown += 30;
  listLayers();
};
function demoScene(scene) {
  const choices = layers().filter((layer) => layer.keys[0] === scene);
  const defaults = demoScenes[scene];
  const names = new Set(choices.map((layer) => layer.keys.at(-1)));
  const layer =
    choices.find((layer) => layer.keys.at(-1) === defaults?.band) || choices[0];
  const rgb =
    defaults?.mode === "rgb" &&
    channelKeys.every((key) => names.has(defaults.channels?.[key]));
  return { ...defaults, layer, mode: rgb ? "rgb" : "singleband" };
}
const previewSize = [96, 96];
const previewStretch = ["p2", "p98"];
function layerPreview(layer, colormap) {
  return client.previewUrl({
    mode: "singleband",
    keys: layer.keys,
    params: {
      tile_size: previewSize,
      stretch_range: previewStretch,
      ...(colormap ? { colormap } : {}),
    },
  });
}
function scenePreview(scene) {
  const { layer, mode, channels, colormap } = demoScene(scene);
  if (mode === "singleband") return layerPreview(layer, colormap);
  return client.previewUrl({
    mode,
    keys: layer.keys.slice(0, -1),
    params: {
      ...channels,
      tile_size: previewSize,
      r_range: previewStretch,
      g_range: previewStretch,
      b_range: previewStretch,
    },
  });
}
function previewImage(url) {
  const image = new Image(48, 48);
  image.alt = "";
  image.loading = "lazy";
  image.decoding = "async";
  image.onerror = () => image.remove();
  image.src = url;
  return image;
}
function selectDemoScene(scene) {
  const { layer, mode, channels, colormap, viewBounds } = demoScene(scene);
  $("layer-search").value = "";
  selectPalette(colormap || "");
  $("color-correction").value = "";
  return choose(layer, { mode, channels, viewBounds });
}
function bandChoices() {
  const prefix = selected.keys.slice(0, -1);
  return [
    ...new Set(
      discovery.layers
        .filter((layer) => prefix.every((key, i) => layer.keys[i] === key))
        .map((layer) => layer.keys.at(-1)),
    ),
  ];
}
function bands(channels) {
  const choices = bandChoices();
  const defaults = { r: "red", g: "green", b: "blue" };
  for (const name of Object.keys(defaults))
    options(
      $(name),
      choices,
      channels?.[name] ??
        (choices.includes($(name).value) ? $(name).value : defaults[name]),
    );
  for (const key of expressionKeys) {
    const field = $(key);
    const available = key === "v1" ? choices : ["", ...choices];
    const defaultBand = { v1: "nir", v2: "red" }[key] || "";
    const current = field.selectedIndex >= 0 ? field.value : defaultBand;
    options(
      field,
      available,
      available.includes(current) ? current : defaultBand,
    );
    if (key !== "v1") field.options[0].textContent = "Unused";
  }
  if (
    appliedExpression &&
    expressionKeys.some(
      (key) =>
        appliedExpression[key] && !choices.includes(appliedExpression[key]),
    )
  )
    appliedExpression = undefined;
  $("ndvi").hidden = !(choices.includes("red") && choices.includes("nir"));
  $("mode").querySelector('[value="rgb"]').disabled = choices.length < 2;
  if (choices.length < 2 && $("mode").value === "rgb")
    $("mode").value = "singleband";
  const candidates = discovery.keys
    .slice(0, -1)
    .filter(
      ({ key }, index) =>
        !(demo && scenePicker.value && index === 0) &&
        temporalValues(discovery.layers, selected, key).length > 1,
    );
  const chosen = $("time-key").value;
  options($("time-key"), ["", ...candidates.map(({ key }) => key)], chosen);
  $("time-key").options[0].textContent = "Choose a key…";
  $("time-controls").hidden = !candidates.length;
  timeOptions();
  showMode();
}
function timeOptions() {
  const key = $("time-key").value,
    values = key ? temporalValues(discovery.layers, selected, key) : [];
  $("time-row").hidden = !key;
  options($("time"), values, selected.values?.[key]);
  const index = values.indexOf($("time").value);
  $("previous-time").disabled = index <= 0;
  $("next-time").disabled = index < 0 || index >= values.length - 1;
}
function showMode() {
  const mode = $("mode").value;
  const awaitingExpression = mode === "compute" && !appliedExpression;
  $("rgb-bands").hidden = mode !== "rgb";
  $("expression-controls").hidden = mode !== "compute";
  $("render-form").hidden = awaitingExpression;
  $("style-empty").hidden = !awaitingExpression;
  $("reset-style").disabled = awaitingExpression;
  $("single-controls").hidden = mode === "rgb";
  $("scalar-contrast").hidden = mode === "rgb";
  $("rgb-contrast").hidden = mode !== "rgb";
  $("rgb-correction").hidden = mode !== "rgb";
  $("auto-contrast").hidden = mode === "compute";
  listLayers();
}
function rangeIds(key) {
  return key === "single"
    ? ["minimum", "maximum"]
    : [key + "-min", key + "-max"];
}
function rangeValue(key) {
  return rangeIds(key).map((id) => Number($(id).value));
}
function autoRange(meta) {
  const p = meta?.percentiles;
  const values = p?.length >= 98 ? [p[1], p[97]] : meta?.range;
  return values?.every(Number.isFinite) ? values : [0, 1];
}
function setRange(key, values, domain = values) {
  const low = Math.min(domain[0], values[0]),
    high = Math.max(domain[1], values[1]);
  const pad = high === low ? Math.max(1, Math.abs(low) * 0.01) : 0;
  const ids = rangeIds(key);
  values.forEach((value, i) => {
    $(ids[i]).value = value;
    const slider = $(key + (i ? "-high" : "-low"));
    slider.min = low - pad;
    slider.max = high + pad;
    slider.step = (high - low + 2 * pad) / 1000;
    slider.value = value;
  });
}
function summary(meta) {
  metadata = meta;
  $("metadata").textContent = JSON.stringify(meta, null, 2);
  const rows = [];
  if (meta.range)
    rows.push(["Value range", meta.range.map(number).join(" to ")]);
  if (meta.mean !== undefined) rows.push(["Mean", number(meta.mean)]);
  if (meta.stdev !== undefined)
    rows.push(["Standard deviation", number(meta.stdev)]);
  if (meta.valid_percentage !== undefined)
    rows.push(["Valid pixels", `${number(meta.valid_percentage)}%`]);
  if (meta.bounds)
    rows.push([
      "Bounds (W, S, E, N)",
      meta.bounds.map((v) => Number(v.toFixed(4))).join(", "),
    ]);
  $("metadata-summary").replaceChildren(
    ...rows.flatMap(([key, value]) => {
      const dt = document.createElement("dt"),
        dd = document.createElement("dd");
      dt.textContent = key;
      dd.textContent = value;
      return [dt, dd];
    }),
  );
}
function updateAttribution(value) {
  if (rasterCredit) map.attributionControl.removeAttribution(rasterCredit);
  const credit = document.createElement("span");
  credit.textContent = typeof value === "string" ? value : "";
  rasterCredit = credit.textContent ? credit.outerHTML : undefined;
  if (rasterCredit) map.attributionControl.addAttribution(rasterCredit);
}
function specification() {
  const mode = $("mode").value;
  const range = (key) => {
    const values = rangeValue(key);
    if (
      rangeIds(key).some((id) => $(id).value.trim() === "") ||
      !values.every(Number.isFinite) ||
      values[0] > values[1]
    )
      throw new Error(
        "The minimum must be a number no greater than the maximum.",
      );
    return values;
  };
  return {
    mode,
    keys: mode === "singleband" ? selected.keys : selected.keys.slice(0, -1),
    params:
      mode === "rgb"
        ? {
            r: $("r").value,
            g: $("g").value,
            b: $("b").value,
            r_range: range("r"),
            g_range: range("g"),
            b_range: range("b"),
            ...($("color-correction").value
              ? { color_transform: $("color-correction").value }
              : {}),
          }
        : {
            stretch_range: range("single"),
            ...(palettePicker.value ? { colormap: palettePicker.value } : {}),
            ...(mode === "compute" ? appliedExpression : {}),
          },
  };
}
function metadataKeys(render) {
  return render.mode === "singleband"
    ? render.keys
    : [
        ...render.keys,
        render.mode === "rgb"
          ? render.params.r
          : render.params[expressionKeys.find((key) => render.params[key])],
      ];
}
let paletteNames = ["", "viridis", "terrain", "plasma", "inferno"];
let paletteColors = {};
function paletteOptions(chosen) {
  if (chosen && !paletteNames.includes(chosen)) paletteNames.push(chosen);
  palettePicker.set(
    paletteNames.map((value) => {
      const label = value
        ? value
            .replace(/_r$/, " (reversed)")
            .replaceAll("_", " ")
            .replace(/^./, (letter) => letter.toUpperCase())
        : "Grayscale";
      const preview = document.createElement("span");
      preview.className = "palette-ramp";
      preview.setAttribute("aria-hidden", "true");
      const stops = paletteColors[value]
        ?.match(/.{8}/g)
        ?.map((color) => `#${color}`);
      if (stops)
        preview.style.background = `linear-gradient(90deg, ${stops.join(", ")})`;
      if (!value)
        preview.style.background = "linear-gradient(90deg, #000, #fff)";
      return { value, label, preview };
    }),
    chosen,
  );
}
function selectPalette(value) {
  if (paletteNames.includes(value)) palettePicker.select(value);
  else paletteOptions(value);
}
async function loadPalettes() {
  const bundled = new URL("./swagger.json", import.meta.url);
  const sources =
    new URL(client.baseUrl).origin === location.origin
      ? [client.url(["swagger.json"]), bundled]
      : [bundled];
  paletteColors = await palettePreviews;
  for (const url of sources) {
    try {
      const spec = await client.request(url);
      const declared = spec.paths["/colormap"].get.parameters.find(
        ({ name }) => name === "colormap",
      ).schema.enum;
      if (!Array.isArray(declared)) continue;
      const names = declared.filter((name) => typeof name === "string" && name);
      if (!names.length) continue;
      paletteNames = ["", ...names];
      break;
    } catch {
      // The bundled palette list also works with an older remote service.
    }
  }
  paletteOptions(palettePicker.value);
}
function paletteSwatches(colormap) {
  return colormap.map(({ rgba: [r, g, b, a] }) => {
    const cell = document.createElement("span");
    cell.className = "swatch";
    cell.style.background = `rgba(${r},${g},${b},${a / 255})`;
    return cell;
  });
}
function showLegend(result, render) {
  $("legend").replaceChildren();
  $("legend").hidden = !result.colormap.length;
  if (!result.colormap.length) return;
  const title = document.createElement("div");
  title.className = "legend-title";
  title.textContent =
    render.mode === "compute" ? "Expression value" : "Raster value";
  const bar = document.createElement("div");
  bar.className = "legend-bar";
  bar.append(...paletteSwatches(result.colormap));
  const labels = document.createElement("div");
  labels.className = "legend-labels";
  for (const value of render.params.stretch_range) {
    const label = document.createElement("span");
    label.textContent = number(value);
    labels.append(label);
  }
  $("legend").append(title, bar, labels);
}
function fit(meta = metadata) {
  if (!meta?.bounds) return;
  const [west, south, east, north] = meta.bounds;
  map.fitBounds(
    [
      [south, west],
      [north, east],
    ],
    {
      maxZoom: 17,
      animate: false,
      paddingTopLeft: mobile.matches ? [24, 40] : [392, 40],
      paddingBottomRight: mobile.matches ? [54, 200] : [100, 80],
    },
  );
}
function discardPendingTiles() {
  pendingTiles?.remove();
  pendingTiles = undefined;
}
async function apply({ fitView = false, restored, viewBounds } = {}) {
  if (
    !selected ||
    nativeIds ||
    loadingSelection ||
    loadingChannels ||
    ($("mode").value === "compute" && !appliedExpression)
  )
    return;
  clearTimeout(timer);
  clearInspection();
  const version = ++generation;
  discardPendingTiles();
  status("Updating map…", { loading: true });
  $("workspace").setAttribute("aria-busy", "true");
  try {
    const render = restored || specification();
    const keys = metadataKeys(render);
    const result = await rendering.run(async (signal) => {
      const [meta, legend] = await Promise.all([
        client.metadata(keys, { signal }),
        render.mode === "rgb"
          ? { colormap: [] }
          : client.legend(
              {
                colormap: render.params.colormap,
                stretch_range: render.params.stretch_range,
              },
              { signal },
            ),
      ]);
      return { meta, legend };
    });
    if (version !== generation) return;
    const next = leafletLayer(L, client, render);
    next.setOpacity(0);
    let failed = false;
    let loaded = false;
    next.once("tileload", () => (loaded = true));
    next.on("tileerror", ({ error }) => {
      if (version === generation) {
        failed = true;
        status(
          error?.kind === "network"
            ? error.message
            : "Some tiles could not load. Try this view again.",
          { error: true },
        );
      }
    });
    const commit = () => {
      if (version !== generation || pendingTiles !== next) return;
      $("workspace").setAttribute("aria-busy", "false");
      if (failed && !loaded) {
        discardPendingTiles();
        return;
      }
      tiles?.remove();
      tiles = next;
      pendingTiles = undefined;
      opacity();
      if (JSON.stringify(keys) === selected.id) layerMetadata = result.meta;
      summary(result.meta);
      updateAttribution(result.meta.metadata?.attribution);
      showLegend(result.legend, render);
      active = render;
      $("header-layer").textContent =
        render.mode === "singleband"
          ? ""
          : `${render.keys.join(" / ")} / ${render.mode === "rgb" ? "RGB" : "Expression"}`;
      $("image-url").href = client.previewUrl(render);
      $("image-url").hidden = false;
      if (!failed) {
        $("status").textContent = selected.title;
        $("notice").hidden = true;
      }
    };
    pendingTiles = next;
    next.once("load", commit);
    if (fitView) fit(viewBounds ? { bounds: viewBounds } : result.meta);
    next.addTo(map);
    if (!next.isLoading()) commit();
  } catch (error) {
    fail(error);
  }
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => apply(), 220);
}
async function updateRgb({ reset = false, fitView = false, viewBounds } = {}) {
  const bands = channelKeys.map((channel) => {
    const keys = [...selected.keys.slice(0, -1), $(channel).value];
    return { channel, keys, id: JSON.stringify(keys) };
  });
  const changed = bands.filter(
    ({ channel, id }) => reset || channelMetadata.get(channel) !== id,
  );
  loadingChannels = true;
  $("render-form").inert = true;
  $("auto-contrast").disabled = true;
  clearTimeout(timer);
  try {
    const results = await channelRequest.run((signal) =>
      Promise.all(changed.map(({ keys }) => client.metadata(keys, { signal }))),
    );
    changed.forEach(({ channel, id }, i) => {
      setRange(channel, autoRange(results[i]), results[i].range);
      channelMetadata.set(channel, id);
    });
  } catch (error) {
    if (error.name === "AbortError") return;
    loadingChannels = false;
    $("render-form").inert = false;
    $("auto-contrast").disabled = false;
    fail(error);
    return;
  }
  loadingChannels = false;
  $("render-form").inert = false;
  $("auto-contrast").disabled = false;
  await apply({ fitView, viewBounds });
}
async function choose(
  layer,
  {
    fitView = true,
    preserveStyle = false,
    mode = "singleband",
    channels,
    viewBounds,
  } = {},
) {
  clearTimeout(timer);
  generation++;
  rendering.cancel();
  channelRequest.cancel();
  discardPendingTiles();
  loadingChannels = false;
  $("auto-contrast").disabled = false;
  clearInspection();
  selected = layer;
  if (!preserveStyle) {
    $("mode").value = mode;
    $("expression").value = "";
    appliedExpression = undefined;
    for (const key of expressionKeys) $(key).selectedIndex = -1;
    $("expression-more-bands").open = false;
  }
  $("header-layer").textContent = "";
  listLayers();
  if (nativeIds) return applyNative();
  loadingSelection = true;
  $("render-form").inert = true;
  $("layer-controls").inert = true;
  status("Loading layer…", { loading: true });
  try {
    const meta = await rendering.run((signal) =>
      client.metadata(layer.keys, { signal }),
    );
    if (selected !== layer) return;
    layerMetadata = meta;
    summary(meta);
    bands(channels);
    if (!preserveStyle) {
      setRange("single", autoRange(meta), meta.range);
    }
    loadingSelection = false;
    $("render-form").inert = false;
    $("layer-controls").inert = false;
    if ($("mode").value === "rgb") await updateRgb({ fitView, viewBounds });
    else if ($("mode").value === "compute" && !appliedExpression) {
      $("notice").hidden = true;
      $("workspace").setAttribute("aria-busy", "false");
    } else await apply({ fitView, viewBounds });
  } catch (error) {
    if (selected === layer) {
      loadingSelection = false;
      $("render-form").inert = false;
      $("layer-controls").inert = false;
    }
    fail(error);
  }
}
async function applyNative() {
  try {
    const result = await rendering.run(async (signal) => ({
      definition: await client.nativeLayer(selected.id, { signal }),
      blob: await client.renderLayer(selected.id, {}, { signal }),
    }));
    if (nativeUrl) URL.revokeObjectURL(nativeUrl);
    nativeBlob = result.blob;
    nativeUrl = URL.createObjectURL(nativeBlob);
    $("native-image").src = nativeUrl;
    summary(result.definition);
    $("status").textContent = selected.title;
    $("notice").hidden = true;
  } catch (error) {
    fail(error);
  }
}

for (const key of ["single", "r", "g", "b"]) {
  const ids = rangeIds(key);
  for (let i = 0; i < 2; i++) {
    const slider = $(key + (i ? "-high" : "-low"));
    slider.oninput = () => {
      const other = Number($(ids[1 - i]).value),
        value = Number(slider.value);
      $(ids[i]).value = i ? Math.max(other, value) : Math.min(other, value);
      slider.value = $(ids[i]).value;
      schedule();
    };
    slider.onchange = () => apply();
    $(ids[i]).onchange = () => {
      setRange(key, rangeValue(key), [
        Number($(key + "-low").min),
        Number($(key + "-high").max),
      ]);
      apply();
    };
  }
}
$("mode").onchange = async () => {
  clearTimeout(timer);
  generation++;
  rendering.cancel();
  discardPendingTiles();
  channelRequest.cancel();
  loadingChannels = false;
  $("render-form").inert = false;
  $("auto-contrast").disabled = false;
  showMode();
  if ($("mode").value === "rgb") return updateRgb();
  if ($("mode").value === "compute") {
    setRange("single", [-1, 1]);
    if (!appliedExpression) {
      $("notice").hidden = true;
      $("workspace").setAttribute("aria-busy", "false");
    }
  } else {
    setRange("single", autoRange(layerMetadata), layerMetadata?.range);
  }
  await apply();
};
for (const key of channelKeys) $(key).onchange = () => updateRgb();
$("color-correction").onchange = () => apply();
$("render-form").onsubmit = (event) => event.preventDefault();
$("expression-controls").onsubmit = (event) => {
  event.preventDefault();
  const expression = $("expression").value.trim();
  if (!expression) return;
  appliedExpression = {
    expression,
    ...Object.fromEntries(
      expressionKeys
        .map((key) => [key, $(key).value])
        .filter(([, value]) => value),
    ),
  };
  showMode();
  apply();
};
$("auto-contrast").onclick = () => {
  if ($("mode").value === "rgb") return updateRgb({ reset: true });
  setRange("single", autoRange(layerMetadata), layerMetadata?.range);
  apply();
};
$("reset-style").onclick = () => {
  selectPalette("");
  $("color-correction").value = "";
  $("opacity").value = 100;
  opacity();
  if ($("mode").value === "rgb") return updateRgb({ reset: true });
  if ($("mode").value === "compute") setRange("single", [-1, 1]);
  else setRange("single", autoRange(layerMetadata), layerMetadata?.range);
  apply();
};
$("ndvi").onclick = () => {
  $("v1").value = "nir";
  $("v2").value = "red";
  $("expression").value = "(1.0*v1-1.0*v2)/(1.0*v1+1.0*v2)";
  $("expression").focus();
};
$("time-key").onchange = timeOptions;
$("time").onchange = () =>
  choose(
    selectTime(
      discovery.layers,
      selected,
      $("time-key").value,
      $("time").value,
    ),
    { fitView: false, preserveStyle: true },
  );
for (const [id, direction] of [
  ["previous-time", -1],
  ["next-time", 1],
])
  $(id).onclick = () => {
    $("time").selectedIndex += direction;
    $("time").dispatchEvent(new Event("change"));
  };
function opacity() {
  const value = Number($("opacity").value);
  $("opacity-value").value = value + "%";
  tiles?.setOpacity(value / 100);
}
$("opacity").oninput = opacity;
$("fit").onclick = () => fit();
$("retry").onclick = () =>
  !selected
    ? discover()
    : nativeIds
      ? applyNative()
      : $("mode").value === "rgb" && layerMetadata
        ? updateRgb()
        : choose(selected, { fitView: false, preserveStyle: true });

map.createPane("land").style.zIndex = 180;
map.createPane("context").style.zIndex = 185;
map.createPane("streets").style.zIndex = 190;
const land = L.geoJSON(null, {
  pane: "land",
  interactive: false,
  attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
  style: { color: "#a0afa0", weight: 1, fillColor: "#d6ded0", fillOpacity: 1 },
});
const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  pane: "streets",
  maxNativeZoom: 19,
  maxZoom: 22,
  attribution:
    '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
});
const contextCredit =
  '<a href="https://openfreemap.org/">OpenFreeMap</a> · © <a href="https://openmaptiles.org/">OpenMapTiles</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
let contextLayer, contextLibrary;
function viewerAsset(tag, file) {
  return new Promise((resolve, reject) => {
    const node = document.createElement(tag);
    const url = new URL(`./vendor/${file}`, import.meta.url);
    if (tag === "link") {
      node.rel = "stylesheet";
      node.href = url;
    } else node.src = url;
    node.onload = resolve;
    node.onerror = reject;
    document.head.append(node);
  });
}
async function contextStyle() {
  const response = await fetch("https://tiles.openfreemap.org/styles/positron");
  if (!response.ok) throw new Error("Positron unavailable");
  const style = await response.json();
  const geography = new Set([
    "water",
    "waterway",
    "water_name",
    "place",
    "boundary",
  ]);
  style.layers = style.layers.filter(
    (layer) =>
      layer.type === "background" ||
      (geography.has(layer["source-layer"]) &&
        !["label_other", "label_village"].includes(layer.id)) ||
      /^(highway_major_|highway_motorway_)/.test(layer.id),
  );
  delete style.sources.ne2_shaded;
  return style;
}
async function showContext() {
  if (!contextLibrary) {
    contextLibrary = Promise.all([
      contextStyle(),
      viewerAsset("link", "maplibre-gl.css"),
      viewerAsset("script", "maplibre-gl.js").then(() =>
        viewerAsset("script", "leaflet-maplibre-gl.js"),
      ),
    ]);
  }
  const [style] = await contextLibrary;
  if ($("basemap").value !== "context" || contextLayer) return;
  const webgl = document.createElement("canvas").getContext("webgl2");
  if (!webgl) throw new Error("WebGL unavailable");
  webgl.getExtension("WEBGL_lose_context")?.loseContext();
  contextLayer = L.maplibreGL({
    pane: "context",
    style,
    padding: 0,
    attributionControl: false,
  }).addTo(map);
  map.attributionControl.addAttribution(contextCredit);
}
$("basemap").onchange = async () => {
  const name = $("basemap").value;
  if (name === "none") land.remove();
  else land.addTo(map);
  if (name === "streets") streets.addTo(map);
  else streets.remove();
  if (name !== "context") {
    if (contextLayer) {
      contextLayer.remove();
      contextLayer = undefined;
      map.attributionControl.removeAttribution(contextCredit);
    }
    return;
  }
  try {
    await showContext();
  } catch {
    if ($("basemap").value === "context") $("basemap").value = "land";
  }
};
if (demo) {
  $("basemap").querySelector('[value="context"]').hidden = false;
  $("basemap").value = "context";
  $("opacity").value = 80;
  opacity();
  map.once("moveend", $("basemap").onchange);
} else {
  $("basemap").onchange();
}
fetch(new URL("./natural-earth-land.geojson", import.meta.url))
  .then((response) => {
    if (!response.ok) throw new Error("Basemap unavailable");
    return response.json();
  })
  .then((data) => land.addData(data))
  .catch(() => {
    const option = $("basemap").querySelector('[value="land"]');
    option.disabled = true;
    if (option.selected) {
      $("basemap").value = "none";
      $("basemap").onchange();
    }
  });
map.on("mousemove", ({ latlng }) => {
  const p = coordinate(latlng);
  $("coordinates").hidden = false;
  $("coordinates").textContent =
    `${p.latitude.toFixed(5)}°, ${p.longitude.toFixed(5)}°`;
});
function clearInspection() {
  inspection.cancel();
  map.closePopup();
  marker?.remove();
  marker = undefined;
}
async function inspect(point) {
  if (!inspecting || !active) return;
  const p = coordinate(point);
  try {
    const result = await inspection.run(async (signal) => {
      const display = await client.inspect(
        active,
        { ...p, zoom: Math.round(map.getZoom()) },
        { signal },
      );
      let source;
      if (client.profile === "native" && active.mode === "singleband") {
        try {
          source = await client.point(active.keys, p, { signal });
        } catch (error) {
          if (error.name === "AbortError") throw error;
        }
      }
      return { display, source };
    });
    const content = document.createElement("div");
    content.id = "inspection";
    const heading = document.createElement("strong");
    heading.textContent = "Pixel";
    content.append(heading);
    const value = document.createElement("span");
    value.className = "pixel-value";
    value.textContent = result.source
      ? result.source.valid
        ? `${number(result.source.value)}${result.source.units ? " " + result.source.units : ""}`
        : "No data"
      : result.display.nodata
        ? "No data"
        : "Display color";
    content.append(value);
    const display = document.createElement("div"),
      color = document.createElement("span");
    color.className = "pixel-color";
    color.style.background = `rgba(${result.display.rgba.slice(0, 3).join(",")},${result.display.rgba[3] / 255})`;
    display.append(
      color,
      document.createTextNode(
        `Display RGBA: ${result.display.rgba.join(", ")}`,
      ),
    );
    content.append(display);
    const coords = document.createElement("div");
    coords.className = "pixel-coordinates";
    coords.textContent = `${p.latitude.toFixed(5)}°, ${p.longitude.toFixed(5)}°`;
    content.append(coords);
    if (marker) map.removeLayer(marker);
    marker = L.circleMarker(point, {
      radius: 4,
      color: "#a1492f",
      weight: 2,
      fillColor: "#fff",
      fillOpacity: 1,
    }).addTo(map);
    L.popup({
      autoPanPaddingTopLeft: mobile.matches ? [20, 20] : [380, 20],
      autoPanPaddingBottomRight: [50, mobile.matches ? 130 : 60],
    })
      .setLatLng(point)
      .setContent(content)
      .openOn(map);
  } catch (error) {
    fail(error);
  }
}
map.on("click", ({ latlng }) => inspect(latlng));
$("map").addEventListener("keydown", (event) => {
  if (event.target === $("map") && event.key === "Enter" && inspecting) {
    event.preventDefault();
    inspect(map.getCenter());
  }
});
map.on("movestart", () => inspection.cancel());
$("inspect").onclick = () => {
  inspecting = !inspecting;
  $("inspect").setAttribute("aria-pressed", String(inspecting));
  $("workspace").classList.toggle("inspecting", inspecting);
  if (!inspecting) clearInspection();
};
async function inspectNative(position) {
  if (!inspecting || !nativeBlob) return;
  try {
    const sample = await inspection.run(() =>
      inspectImage(nativeBlob, position),
    );
    status(`Display RGBA: ${sample.rgba.join(", ")}`, { transient: true });
  } catch (error) {
    fail(error);
  }
}
$("native-image").onclick = (event) => {
  const r = event.target.getBoundingClientRect();
  inspectNative([
    (event.clientX - r.left) / r.width,
    (event.clientY - r.top) / r.height,
  ]);
};
$("native-image").onkeydown = (event) => {
  if (event.key === "Enter" && inspecting) inspectNative([0.5, 0.5]);
};

async function copy(value, message, target) {
  try {
    await navigator.clipboard.writeText(value);
    target.textContent = message;
  } catch {
    target.textContent = "Select the text and copy it with your keyboard.";
  }
}
$("share").onclick = async () => {
  if (!canShare || !active) return;
  $("share-dialog").showModal();
  $("share-note").textContent = "Creating link…";
  $("share-link").value = "";
  const version = generation;
  try {
    const point = coordinate(map.getCenter());
    const state = await createState({
      baseUrl: client.baseUrl,
      profile: client.profile,
      render: active,
      sourceRevision,
      view: { center: [point.longitude, point.latitude], zoom: map.getZoom() },
      timeKey: $("time-key").value || null,
    });
    if (version !== generation)
      throw new DOMException("View was replaced", "AbortError");
    history.replaceState(null, "", encodeState(state));
    $("share-link").value = location.href;
    $("share-note").textContent =
      sourceRevision === "unversioned"
        ? "This link uses the current catalog. Its imagery may change."
        : "View link ready.";
  } catch (error) {
    if (error.name !== "AbortError")
      $("share-note").textContent =
        "Could not create a view link. " + error.message;
  }
};
$("close-share").onclick = () => $("share-dialog").close();
$("copy-share").onclick = () => {
  if ($("share-link").value)
    copy($("share-link").value, "Link copied.", $("share-note"));
};
$("share-link").onclick = () => $("share-link").select();
$("copy-metadata").onclick = () =>
  copy($("metadata").textContent, "Metadata copied.", $("copy-metadata"));
async function restore(fragment) {
  try {
    const state = await restoring.run(() =>
      restoreState(fragment, {
        baseUrl: client.baseUrl,
        profile: client.profile,
        sourceRevision,
      }),
    );
    const layer = discovery.layers.find(
      (item) =>
        JSON.stringify(item.keys) ===
        JSON.stringify(metadataKeys(state.render)),
    );
    if (!layer)
      throw new Error("The saved layer is no longer in this catalog.");
    selected = layer;
    layerMetadata = undefined;
    if (demo) scenePicker.select(layer.keys[0]);
    bands();
    $("time-key").value = state.timeKey || "";
    timeOptions();
    $("mode").value = state.render.mode;
    const params = state.render.params;
    appliedExpression =
      state.render.mode === "compute"
        ? Object.fromEntries(
            Object.entries(params).filter(([key]) =>
              /^(expression|v[1-5])$/.test(key),
            ),
          )
        : undefined;
    showMode();
    setRange("single", params.stretch_range || params.r_range || [0, 1]);
    for (const key of ["r", "g", "b"])
      setRange(key, params[key + "_range"] || [0, 1]);
    selectPalette(params.colormap || "");
    for (const key of [...channelKeys, "v1", "expression"])
      if (params[key] !== undefined) $(key).value = params[key];
    for (const key of expressionKeys.slice(1)) $(key).value = params[key] || "";
    $("expression-more-bands").open = expressionKeys
      .slice(2)
      .some((key) => params[key]);
    if (state.render.mode === "rgb") {
      for (const channel of channelKeys)
        channelMetadata.set(
          channel,
          JSON.stringify([...state.render.keys, params[channel]]),
        );
    }
    const correction =
      state.render.mode === "rgb" ? params.color_transform || "" : "";
    const selector = $("color-correction");
    if (![...selector.options].some(({ value }) => value === correction))
      selector.add(new Option("Custom correction", correction));
    selector.value = correction;
    map.setView([state.view.center[1], state.view.center[0]], state.view.zoom, {
      animate: false,
    });
    await apply({ restored: state.render });
  } catch (error) {
    fail(error);
  }
}
window.addEventListener("hashchange", () => {
  if (discovery && location.hash) restore(location.hash);
});
window.addEventListener("pagehide", () => {
  clearTimeout(timer);
  rendering.cancel();
  inspection.cancel();
  restoring.cancel();
  channelRequest.cancel();
  if (nativeUrl) URL.revokeObjectURL(nativeUrl);
});
async function discover({ refresh = false } = {}) {
  status("Reading catalog…", { loading: true });
  try {
    const connection = await connectService(serverUrl);
    client = connection.client;
    const palettes = loadPalettes();
    const { identity } = connection;
    sourceRevision = identity.source_revision || sourceRevision;
    canShare =
      isSecureContext &&
      !loopback(location.hostname) &&
      !loopback(serverUrl.hostname);
    try {
      discovery = await client.discover();
      nativeIds = undefined;
    } catch (error) {
      if (
        error.kind !== "http" ||
        error.status !== 400 ||
        client.profile !== "native"
      )
        throw error;
      nativeIds = (await client.nativeLayers()).layers;
    }
    await palettes;
    if (demo) demoScenes = await sceneDefaults;
    $("layer-count").textContent = layers().length;
    $("share").hidden = !canShare || !!nativeIds || !layers().length;
    $("share").disabled = !layers().length || !!nativeIds;
    $("layer-controls").hidden = !layers().length || !!nativeIds;
    $("tab-style").disabled = !layers().length || !!nativeIds;
    $("tab-details").disabled = !layers().length;
    $("fit").disabled = !layers().length || !!nativeIds;
    $("inspect").disabled = !layers().length;
    $("empty").hidden = layers().length > 0;
    $("map").hidden = !!nativeIds;
    $("native-stage").hidden = !nativeIds;
    $("basemap").disabled = !!nativeIds;
    $("api-docs").href = client.baseUrl + "/apidoc";
    $("service-address").textContent = client.baseUrl;
    if (demo && !nativeIds && layers().length) {
      const available = [...new Set(layers().map((layer) => layer.keys[0]))];
      const ordered = [
        ...new Set([...Object.keys(demoScenes), ...available]),
      ].filter((scene) => available.includes(scene));
      const current = selected?.keys[0];
      scenePicker.set(
        ordered.map((value) => ({
          value,
          label: demoScenes[value]?.label || value,
          preview: previewImage(scenePreview(value)),
        })),
        ordered.includes(current) ? current : ordered[0],
      );
      $("demo-scene-control").hidden = ordered.length < 2;
    }
    if (hosted) {
      for (const link of $("pane-details").querySelectorAll("nav a")) {
        const url = new URL(link.href);
        url.searchParams.set("service", client.baseUrl);
        link.href = url;
      }
    }
    listLayers();
    if (!layers().length) {
      $("header-layer").textContent = "Empty catalog";
      $("notice").hidden = true;
      return;
    }
    const previous = layers().find((layer) => layer.id === selected?.id);
    if (refresh && previous)
      await choose(previous, { fitView: false, preserveStyle: true });
    else if (location.hash && !nativeIds) await restore(location.hash);
    else if (demo && !nativeIds) await selectDemoScene(scenePicker.value);
    else await choose(previous || layers()[0]);
  } catch (error) {
    fail(error);
  }
}
$("refresh").onclick = async () => {
  $("refresh").disabled = true;
  try {
    await discover({ refresh: true });
  } finally {
    $("refresh").disabled = false;
  }
};
document.querySelector(".brand").onclick = (event) => {
  event.preventDefault();
  tab("layers");
  fit();
};
function validateServer(url) {
  new Client(url);
  if (
    location.protocol === "https:" &&
    url.protocol === "http:" &&
    !loopback(url.hostname)
  )
    throw new Error("Enter an HTTPS tile server URL.");
}
$("change-server").hidden = !hosted;
$("change-server").onclick = () => $("server-dialog").showModal();
$("close-server").onclick = () => $("server-dialog").close();
$("server-form").onsubmit = (event) => {
  event.preventDefault();
  try {
    const url = new URL($("server-url").value);
    validateServer(url);
    pageUrl.search = "";
    pageUrl.searchParams.set("service", url.href);
    pageUrl.hash = "";
    location.assign(pageUrl);
  } catch (error) {
    $("server-error").textContent = error.message;
  }
};
panel(false);
if (hosted && !pageUrl.searchParams.has("service")) {
  $("header-layer").textContent = "";
  $("server-dialog").showModal();
} else {
  try {
    serverUrl = serviceUrl();
    validateServer(serverUrl);
    $("server-url").value = serverUrl.href;
    $("refresh").disabled = false;
    await discover();
  } catch (error) {
    fail(error);
    $("retry").hidden = true;
  }
}
