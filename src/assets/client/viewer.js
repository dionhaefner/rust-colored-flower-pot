import {
  Client,
  LatestRequest,
  createState,
  encodeState,
  restoreState,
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
  channelRequest = new LatestRequest(),
  observationRequest = new LatestRequest();
const mobile = matchMedia("(max-width: 700px)");
const channelKeys = ["r", "g", "b"];
const expressionKeys = ["v1", "v2", "v3", "v4", "v5"];
let discovery,
  selected,
  displayedLayer,
  renderedBounds,
  layerMetadata,
  relatedBands = [],
  observationChoices = [],
  appliedExpression,
  active,
  tiles,
  pendingTiles,
  pendingFit,
  nativeIds,
  nativeBlob,
  nativeUrl,
  rasterCredit,
  marker;
const channelMetadata = new Map();
let inputMetadata = new Map();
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
const datasetPageSize = 1000;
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
  { error = false, loading = false, transient = false, retry = error } = {},
) {
  clearTimeout(noticeTimer);
  $("status").textContent = message;
  $("notice").hidden = false;
  $("notice").dataset.error = error;
  $("notice").dataset.loading = loading;
  $("retry").hidden = !retry;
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
  const buttons = () => [...rows.querySelectorAll("button")];
  let value = "";
  function select(chosen) {
    value = chosen;
    for (const row of buttons()) {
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
    const choices = buttons();
    const index = choices.indexOf(document.activeElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? choices.length - 1
          : index < 0
            ? choices.indexOf(rows.querySelector('[aria-pressed="true"]'))
            : index + (event.key === "ArrowDown" ? 1 : -1);
    choices[Math.max(0, Math.min(next, choices.length - 1))]?.focus();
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
        ...items.flatMap(({ value, label, preview, heading }) => {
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
          if (!heading) return [row];
          const title = document.createElement("h4");
          title.className = "picker-heading";
          title.textContent = heading;
          return [title, row];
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
const demoHeader = $("demo-header-info");
const demoInfoButton = demoHeader?.querySelector("summary");
let previewingDemoInfo = false;
function closeDemoInfo() {
  demoHeader.open = previewingDemoInfo = false;
}
if (demoHeader) {
  const previewDemoInfo = () => {
    if (!demoHeader.open) demoHeader.open = previewingDemoInfo = true;
  };
  demoHeader.onpointerenter = (event) => {
    if (event.pointerType === "mouse") previewDemoInfo();
  };
  demoHeader.onpointerleave = () => {
    if (previewingDemoInfo && !demoHeader.querySelector(":focus-visible"))
      closeDemoInfo();
  };
  demoInfoButton.onfocus = () => {
    if (demoInfoButton.matches(":focus-visible")) previewDemoInfo();
  };
  demoHeader.onfocusout = (event) => {
    if (
      previewingDemoInfo &&
      !demoHeader.contains(event.relatedTarget) &&
      !demoHeader.matches(":hover")
    )
      closeDemoInfo();
  };
  demoInfoButton.onclick = (event) => {
    if (previewingDemoInfo) {
      event.preventDefault();
      previewingDemoInfo = false;
    }
  };
  document.addEventListener("pointerdown", (event) => {
    if (!demoHeader.contains(event.target)) closeDemoInfo();
  });
}
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (demoHeader?.open) {
    if (demoHeader.contains(document.activeElement)) demoInfoButton.focus();
    closeDemoInfo();
  } else if (mobile.matches && !document.querySelector("dialog[open]")) {
    panel(false);
    $("panel-toggle").focus();
  }
});

function layers() {
  return nativeIds
    ? nativeIds.map((id) => ({ id, title: id, keys: [id] }))
    : discovery?.layers || [];
}
function datasetLayer(keys, definitions = discovery.keys) {
  if (keys.some((key) => typeof key !== "string"))
    throw new Error("Invalid dataset discovery response.");
  if (keys.some((key) => !key || key === "." || key === "..")) return;
  return {
    id: JSON.stringify(keys),
    title: keys.join(" / "),
    keys,
    values: Object.fromEntries(definitions.map(({ key }, i) => [key, keys[i]])),
  };
}
async function datasetPage(options) {
  const definitions = discovery.keys;
  const { datasets } = await client.datasets(options);
  if (!Array.isArray(datasets))
    throw new Error("Invalid dataset discovery response.");
  return {
    rows: datasets.length,
    layers: datasets
      .map((row) =>
        datasetLayer(
          definitions.map(({ key }) => row[key]),
          definitions,
        ),
      )
      .filter(Boolean),
  };
}
function rememberLayer(layer) {
  if (discovery.ids.has(layer.id)) return;
  discovery.ids.add(layer.id);
  discovery.layers.push(layer);
}
async function moreDatasets() {
  const catalog = discovery;
  if (!catalog?.more || catalog.loading) return;
  catalog.loading = true;
  listLayers();
  try {
    const result = await datasetPage({
      page: catalog.page,
      limit: datasetPageSize,
    });
    if (catalog !== discovery) return;
    catalog.page++;
    catalog.more = result.rows === datasetPageSize;
    catalog.skipped += result.rows - result.layers.length;
    for (const layer of result.layers) rememberLayer(layer);
  } finally {
    catalog.loading = false;
    if (catalog === discovery) listLayers();
  }
}
function searchTerms() {
  return $("layer-search")
    .value.trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}
function matchingLayers(terms, scene = demo ? scenePicker.value : "") {
  return layers().filter(
    (layer) =>
      (!scene || layer.keys[0] === scene) &&
      terms.every((term) => layer.title.toLocaleLowerCase().includes(term)),
  );
}
function isDisplayedDemoScene(layer) {
  return demo && layer.keys[0] === displayedLayer?.keys[0];
}
function listLayers() {
  const focused = document.activeElement?.dataset.layerId;
  const terms = searchTerms();
  const scene = demo ? scenePicker.value : "";
  const found = matchingLayers(terms, scene);
  const more = !nativeIds && discovery?.more;
  const skipped = !nativeIds && discovery?.skipped;
  $("layer-count").textContent = `${layers().length}${more ? "+" : ""}`;
  $("search-summary").textContent = [
    terms.length &&
      `${found.length} matching ${more ? "loaded " : ""}${found.length === 1 ? "layer" : "layers"}`,
    skipped &&
      `${skipped} ${skipped === 1 ? "layer has" : "layers have"} keys that cannot be opened in a web URL.`,
  ]
    .filter(Boolean)
    .join(" ");
  $("no-results").hidden = found.length > 0 || !terms.length || more;
  $("more-layers").hidden = found.length <= shown && !more;
  $("more-layers").disabled = !!discovery?.loading;
  $("more-layers").textContent =
    terms.length && found.length <= shown && more
      ? "Search more layers"
      : "Show more layers";
  $("layer-list").replaceChildren(
    ...found.slice(0, shown).map((layer) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.layerId = layer.id;
      button.className = "layer-row";
      button.setAttribute("aria-label", layer.title);
      const displayed =
        layer.id === displayedLayer?.id &&
        (nativeIds || active?.mode === "singleband");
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
        choose(layer, { fitView: !isDisplayedDemoScene(layer) });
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
$("more-layers").onclick = async () => {
  const catalog = discovery;
  const query = $("layer-search").value;
  const terms = searchTerms();
  const visible = $("layer-list").children.length;
  if (visible >= shown) shown += 30;
  listLayers();
  if ($("layer-list").children.length >= shown) return;
  try {
    const matches = matchingLayers(terms).length;
    do {
      await moreDatasets();
    } while (
      terms.length &&
      catalog === discovery &&
      catalog?.more &&
      query === $("layer-search").value &&
      matchingLayers(terms).length === matches
    );
    if (!selected && layers().length) {
      updateLayerAvailability();
      await choose(matchingLayers(terms)[0] || layers()[0]);
    }
  } catch (error) {
    status(
      `Could not load more layers. ${error.detail?.message || error.message}`,
      { error: true, retry: false },
    );
  }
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
  if (displayedLayer && displayedLayer.keys[0] !== scene) {
    tiles?.remove();
    tiles = active = displayedLayer = renderedBounds = undefined;
    $("legend").hidden = $("image-url").hidden = true;
    $("header-layer").textContent = "";
    $("metadata").textContent = "";
    $("metadata-summary").replaceChildren();
    updateAttribution();
  }
  $("layer-search").value = "";
  $("color-correction").value = "";
  return choose(layer, { mode, channels, viewBounds, colormap });
}
function bandChoices() {
  const prefix = selected.keys.slice(0, -1);
  return [
    ...new Set(
      [...discovery.layers, ...relatedBands, selected]
        .filter((layer) => prefix.every((key, i) => layer.keys[i] === key))
        .map((layer) => layer.keys.at(-1)),
    ),
  ];
}
async function relatedDatasets(filters, signal) {
  if (
    !discovery.more ||
    !Object.keys(filters).length ||
    Object.values(filters).some(
      (value) => value.startsWith("[") && value.endsWith("]"),
    )
  )
    return [];
  const limit = 1000;
  const result = await datasetPage({ filters, limit, signal });
  return result.layers;
}
function observationFilters(layer, key) {
  const stac =
    discovery.keys.map(({ key }) => key).join() ===
    "collection,datetime,item,asset";
  const band =
    $("mode").value === "singleband" ? null : discovery.keys.at(-1).key;
  return Object.fromEntries(
    Object.entries(layer.values).filter(
      ([name]) =>
        name !== key &&
        name !== band &&
        !(stac && key === "datetime" && name === "item"),
    ),
  );
}
function matchingObservations(layer, key, extra = []) {
  const filters = Object.entries(observationFilters(layer, key));
  const composite = $("mode").value !== "singleband";
  const matches = new Map();
  for (const candidate of [...discovery.layers, ...extra, layer]) {
    if (!filters.every(([name, value]) => candidate.values[name] === value))
      continue;
    const group = composite
      ? JSON.stringify(candidate.keys.slice(0, -1))
      : candidate.id;
    if (!matches.has(group) || candidate.keys.at(-1) === layer.keys.at(-1))
      matches.set(group, candidate);
  }
  return [...matches.values()].sort(
    (a, b) =>
      a.values[key].localeCompare(b.values[key], undefined, {
        numeric: true,
      }) || a.id.localeCompare(b.id),
  );
}
function bands(channels) {
  const choices = bandChoices();
  const defaults = { r: "red", g: "green", b: "blue" };
  const reserved = new Set(
    Object.values(defaults).filter((value) => choices.includes(value)),
  );
  for (const name of channelKeys) {
    const preferred =
      channels?.[name] ??
      (choices.includes(defaults[name])
        ? defaults[name]
        : choices.find((value) => !reserved.has(value)));
    if (preferred) reserved.add(preferred);
    options($(name), ["", ...choices], preferred);
    $(name).options[0].textContent = "Choose a band…";
  }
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
  $("ndvi").hidden = !(choices.includes("red") && choices.includes("nir"));
  $("mode").querySelector('[value="rgb"]').disabled =
    choices.length < 2 && $("mode").value !== "rgb";
  observationControls();
  showMode();
}
function observationControls() {
  const candidates = discovery.keys
    .slice(0, -1)
    .filter(
      ({ key }, index) =>
        !(demo && scenePicker.value && index === 0) &&
        (discovery.more || matchingObservations(selected, key).length > 1),
    );
  const chosen = $("time-key").value;
  options($("time-key"), ["", ...candidates.map(({ key }) => key)], chosen);
  $("time-key").options[0].textContent = "Choose a key…";
  $("time-controls").hidden = !candidates.length;
  timeOptions();
}
async function timeOptions() {
  observationRequest.cancel();
  const key = $("time-key").value;
  const layer = selected;
  $("time-row").hidden = !key;
  if (!key) return;
  const show = (extra) => {
    observationChoices = matchingObservations(layer, key, extra);
    const dates = observationChoices.map((candidate) => candidate.values[key]);
    const counts = new Map();
    for (const date of dates) counts.set(date, (counts.get(date) || 0) + 1);
    $("time").replaceChildren(
      ...observationChoices.map((candidate, i) => {
        const date = dates[i];
        const duplicate = counts.get(date) > 1;
        return new Option(
          duplicate ? `${date} (${candidate.values.item})` : date,
          duplicate ? candidate.id : date,
          false,
          candidate.id === layer.id,
        );
      }),
    );
    const index = $("time").selectedIndex;
    $("previous-time").disabled = index <= 0;
    $("next-time").disabled =
      index < 0 || index >= observationChoices.length - 1;
  };
  show([]);
  if (!discovery.more) return;
  try {
    const extra = await observationRequest.run((signal) =>
      relatedDatasets(observationFilters(layer, key), signal),
    );
    if (selected === layer) show(extra);
  } catch (error) {
    if (error.name !== "AbortError") fail(error);
  }
}
function showMode() {
  const mode = $("mode").value;
  const awaitingExpression = mode === "compute" && !appliedExpression;
  const categorical =
    mode === "singleband" && categories(layerMetadata).length > 0;
  $("rgb-bands").hidden = mode !== "rgb";
  $("expression-controls").hidden = mode !== "compute";
  $("render-form").hidden = awaitingExpression;
  $("style-empty").hidden = !awaitingExpression;
  $("reset-style").disabled = awaitingExpression;
  $("single-controls").hidden = mode === "rgb" || categorical;
  $("scalar-contrast").hidden = mode === "rgb" || categorical;
  $("rgb-contrast").hidden = mode !== "rgb";
  $("rgb-correction").hidden = mode !== "rgb";
  $("auto-contrast").hidden = mode === "compute" || categorical;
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
  if (p?.length >= 98 && [p[1], p[97]].every(Number.isFinite)) {
    const bounds = [p[1], p[97]];
    const width = bounds[1] - bounds[0];
    if (Number.isFinite(width) && width > 0) {
      for (let digits = 5; digits < 16; digits++) {
        const rounded = bounds.map((value) =>
          Number(value.toPrecision(digits)),
        );
        if (
          rounded.every(
            (value, i) => Math.abs(value - bounds[i]) <= width / 1000,
          )
        )
          return rounded;
      }
    }
    return bounds;
  }
  return meta?.range?.every(Number.isFinite) ? meta.range : [0, 1];
}
function storedStyle(meta) {
  return meta?.metadata?.defaults ?? {};
}
function categories(meta) {
  const values = storedStyle(meta).categories;
  return Array.isArray(values) ? values : [];
}
function resetScalarStyle(meta) {
  const defaults = storedStyle(meta);
  selectPalette(defaults.colormap || "");
  setRange("single", defaults.stretch || autoRange(meta), meta?.range);
}
async function metadataFor(keys, signal) {
  const cache = inputMetadata;
  const id = JSON.stringify(keys);
  if (cache.has(id)) return cache.get(id);
  const result = await client.metadata(keys, { signal });
  cache.set(id, result);
  return result;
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
  const correction = $("color-correction").value.trim().replace(/\s+/g, " ");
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
            ...(correction ? { color_transform: correction } : {}),
          }
        : mode === "singleband" && categories(layerMetadata).length
          ? {}
          : {
              stretch_range: range("single"),
              ...(palettePicker.value
                ? { colormap: palettePicker.value }
                : mode === "singleband" && storedStyle(layerMetadata).colormap
                  ? { colormap: "gray" }
                  : {}),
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
const commonPalettes = [
  "",
  "viridis",
  "cividis",
  "plasma",
  "inferno",
  "magma",
  "terrain",
  "rdbu",
];
let paletteNames = [...commonPalettes];
let paletteColors = {};
function paletteOptions(chosen) {
  if (chosen && !paletteNames.includes(chosen)) paletteNames.push(chosen);
  const common = commonPalettes.filter((name) => paletteNames.includes(name));
  const others = paletteNames.filter((name) => !common.includes(name));
  palettePicker.set(
    [...common, ...others].map((value, index) => {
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
      const heading =
        index === 0
          ? "Common palettes"
          : index === common.length
            ? "More palettes"
            : undefined;
      return { value, label, preview, heading };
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
  if (result.categories?.length) {
    $("legend").hidden = false;
    const list = document.createElement("ul");
    list.className = "legend-categories";
    for (const { value, color } of result.categories) {
      const item = document.createElement("li");
      item.append(
        ...paletteSwatches([{ rgba: color }]),
        document.createTextNode(number(value)),
      );
      list.append(item);
    }
    $("legend").append(list);
    return;
  }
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
  for (const value of result.range) {
    const label = document.createElement("span");
    label.textContent = number(value);
    labels.append(label);
  }
  $("legend").append(title, bar, labels);
}
function footprint(inputs) {
  const bounds = inputs.map((input) => input.bounds).filter(Boolean);
  if (!bounds.length) return;
  const [start, , end] = bounds[0];
  const center = (start + (end < start ? end + 360 : end)) / 2;
  return bounds.reduce(
    ([left, bottom, right, top], [west, south, east, north]) => {
      if (east < west) east += 360;
      const offset = 360 * Math.round((center - (west + east) / 2) / 360);
      return [
        Math.min(left, west + offset),
        Math.min(bottom, south),
        Math.max(right, east + offset),
        Math.max(top, north),
      ];
    },
    [Infinity, Infinity, -Infinity, -Infinity],
  );
}
function fit(bounds = renderedBounds) {
  if (!bounds) return;
  const [west, south, east, north] = bounds;
  map.fitBounds(
    [
      [south, west],
      [north, east < west ? east + 360 : east],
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
  if (pendingFit) {
    map.setView(pendingFit.center, pendingFit.zoom, { animate: false });
    pendingFit = undefined;
  }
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
    const inputs =
      render.mode === "singleband"
        ? [keys]
        : (render.mode === "rgb" ? channelKeys : expressionKeys)
            .filter((key) => render.params[key])
            .map((key) => [...render.keys, render.params[key]]);
    const categoryStyle =
      render.mode === "singleband" && !render.params.colormap
        ? categories(layerMetadata)
        : [];
    const range =
      render.params.stretch_range ||
      storedStyle(layerMetadata).stretch ||
      autoRange(layerMetadata);
    const result = await rendering.run(async (signal) => {
      const [sources, legend] = await Promise.all([
        Promise.all(inputs.map((input) => metadataFor(input, signal))),
        categoryStyle.length
          ? { categories: categoryStyle }
          : render.mode === "rgb"
            ? { colormap: [] }
            : client.legend(
                {
                  colormap: render.params.colormap,
                  stretch_range: range,
                },
                { signal },
              ),
      ]);
      let note;
      const bounds = footprint(sources);
      if (client.profile === "terracotta" && bounds) {
        if (bounds[0] < -180 || bounds[2] > 180) {
          note =
            "This server uses Terracotta tiles. Coverage may be incomplete across the antimeridian.";
        } else if (
          render.mode === "rgb" &&
          sources.some(
            (source) =>
              source.bounds &&
              source.bounds.some(
                (value, i) => value !== sources[0].bounds?.[i],
              ),
          )
        ) {
          note =
            "This server may omit RGB tiles outside the shared footprint of all three bands.";
        }
      }
      return { meta: sources[0], legend, bounds, note };
    });
    if (version !== generation) return;
    const next = leafletLayer(L, client, render);
    next.options.noWrap = client.profile !== "native";
    next.options.updateWhenZooming = false;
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
        if (displayedLayer)
          status(
            `Could not load ${selected.title}. Still showing ${displayedLayer.title}.`,
            { error: true },
          );
        return;
      }
      tiles?.remove();
      tiles = next;
      pendingTiles = undefined;
      pendingFit = undefined;
      opacity();
      if (JSON.stringify(keys) === selected.id) layerMetadata = result.meta;
      summary(result.meta);
      renderedBounds = result.bounds;
      updateAttribution(result.meta.metadata?.attribution);
      showLegend({ ...result.legend, range }, render);
      active = render;
      displayedLayer = selected;
      listLayers();
      $("header-layer").textContent =
        render.mode === "singleband"
          ? ""
          : `${render.keys.join(" / ")} / ${render.mode === "rgb" ? "RGB" : "Expression"}`;
      $("image-url").href = client.previewUrl(render);
      $("image-url").hidden = false;
      if (!failed && result.note) status(result.note);
      else if (!failed) {
        $("status").textContent = selected.title;
        $("notice").hidden = true;
      }
    };
    pendingTiles = next;
    next.once("load", commit);
    if (fitView) {
      if (tiles) pendingFit = { center: map.getCenter(), zoom: map.getZoom() };
      fit(viewBounds || result.bounds);
    }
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
  if (channelKeys.some((key) => !$(key).value)) {
    channelRequest.cancel();
    loadingChannels = false;
    $("render-form").inert = false;
    $("auto-contrast").disabled = false;
    $("workspace").setAttribute("aria-busy", "false");
    status("Choose a band for each RGB channel.");
    return;
  }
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
      Promise.all(changed.map(({ keys }) => metadataFor(keys, signal))),
    );
    changed.forEach(({ channel, id }, i) => {
      setRange(
        channel,
        (reset ? null : storedStyle(results[i]).stretch) ||
          autoRange(results[i]),
        results[i].range,
      );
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
    colormap,
  } = {},
) {
  clearTimeout(timer);
  generation++;
  rendering.cancel();
  restoring.cancel();
  channelRequest.cancel();
  observationRequest.cancel();
  discardPendingTiles();
  loadingChannels = false;
  $("auto-contrast").disabled = false;
  clearInspection();
  selected = layer;
  layerMetadata = undefined;
  inputMetadata = new Map();
  relatedBands = [];
  if (!preserveStyle) {
    $("mode").value = mode;
    $("expression").value = "";
    appliedExpression = undefined;
    for (const key of expressionKeys) $(key).selectedIndex = -1;
    $("expression-more-bands").open = false;
    channelMetadata.clear();
  }
  listLayers();
  if (nativeIds) return applyNative();
  loadingSelection = true;
  $("render-form").inert = true;
  $("layer-controls").inert = true;
  $("workspace").setAttribute("aria-busy", "true");
  status("Loading layer…", { loading: true });
  try {
    const [meta, siblings] = await rendering.run((signal) =>
      Promise.all([
        metadataFor(layer.keys, signal),
        relatedDatasets(
          Object.fromEntries(Object.entries(layer.values).slice(0, -1)),
          signal,
        ),
      ]),
    );
    if (selected !== layer) return;
    layerMetadata = meta;
    relatedBands = siblings;
    rememberLayer(layer);
    bands(channels);
    if (!preserveStyle) {
      resetScalarStyle(meta);
      if (colormap) selectPalette(colormap);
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
  $("workspace").setAttribute("aria-busy", "true");
  status("Loading layer…", { loading: true });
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
    displayedLayer = selected;
    listLayers();
    $("status").textContent = selected.title;
    $("notice").hidden = true;
    $("workspace").setAttribute("aria-busy", "false");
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
  observationControls();
  showMode();
  if ($("mode").value === "rgb") return updateRgb();
  if ($("mode").value === "compute") {
    setRange("single", [-1, 1]);
    if (!appliedExpression) {
      $("notice").hidden = true;
      $("workspace").setAttribute("aria-busy", "false");
    }
  } else {
    resetScalarStyle(layerMetadata);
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
  $("color-correction").value = "";
  $("opacity").value = 100;
  opacity();
  if ($("mode").value === "rgb") return updateRgb({ reset: true });
  if ($("mode").value === "compute") {
    selectPalette("");
    setRange("single", [-1, 1]);
  } else resetScalarStyle(layerMetadata);
  apply();
};
$("ndvi").onclick = () => {
  $("v1").value = "nir";
  $("v2").value = "red";
  $("expression").value = "(1.0*v1-1.0*v2)/(1.0*v1+1.0*v2)";
  $("expression").focus();
};
$("time-key").onchange = timeOptions;
$("time").onchange = async () => {
  const layer = observationChoices[$("time").selectedIndex];
  if (!layer || selected.id === layer.id) return;
  const mode = $("mode").value;
  const channels =
    mode === "rgb"
      ? Object.fromEntries(channelKeys.map((key) => [key, $(key).value]))
      : undefined;
  const required = channels || (mode === "compute" ? appliedExpression : {});
  const prefix = layer.keys.slice(0, -1);
  try {
    const siblings = await observationRequest.run((signal) =>
      relatedDatasets(
        Object.fromEntries(Object.entries(layer.values).slice(0, -1)),
        signal,
      ),
    );
    const available = new Set(
      [...discovery.layers, ...siblings, layer]
        .filter((candidate) =>
          prefix.every((key, i) => candidate.keys[i] === key),
        )
        .map((candidate) => candidate.keys.at(-1)),
    );
    const missing = [
      ...new Set(
        Object.entries(required || {})
          .filter(
            ([key, band]) =>
              key !== "expression" && band && !available.has(band),
          )
          .map(([, band]) => band),
      ),
    ];
    if (missing.length) {
      $("time").selectedIndex = observationChoices.findIndex(
        ({ id }) => id === selected.id,
      );
      status(
        `This observation is missing ${missing.join(", ")}. Choose another observation or change the display mode.`,
        { error: true, retry: false },
      );
      return;
    }
    await choose(layer, { fitView: false, preserveStyle: true, channels });
  } catch (error) {
    fail(error);
  }
};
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
$("retry").onclick = () => {
  if (!selected) return discover();
  if (nativeIds) return applyNative();
  const fitView =
    selected.id !== displayedLayer?.id && !isDisplayedDemoScene(selected);
  return $("mode").value === "rgb" && layerMetadata
    ? updateRgb({ fitView })
    : choose(selected, { fitView, preserveStyle: !!layerMetadata });
};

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
  clearTimeout(timer);
  const version = ++generation;
  rendering.cancel();
  channelRequest.cancel();
  discardPendingTiles();
  try {
    const [state, layer, meta, siblings] = await restoring.run(
      async (signal) => {
        const state = await restoreState(fragment, {
          baseUrl: client.baseUrl,
          profile: client.profile,
          sourceRevision,
        });
        const keys = metadataKeys(state.render);
        const layer =
          discovery.layers.find((item) => item.id === JSON.stringify(keys)) ||
          datasetLayer(keys);
        if (!layer)
          throw new Error("The saved layer is no longer in this catalog.");
        const [meta, siblings] = await Promise.all([
          client.metadata(keys, { signal }),
          relatedDatasets(
            Object.fromEntries(Object.entries(layer.values).slice(0, -1)),
            signal,
          ),
        ]);
        return [state, layer, meta, siblings];
      },
    );
    if (version !== generation) return;
    selected = layer;
    layerMetadata = meta;
    relatedBands = siblings;
    inputMetadata = new Map([[layer.id, meta]]);
    loadingSelection = loadingChannels = false;
    $("layer-controls").inert = $("render-form").inert = false;
    if (demo) scenePicker.select(layer.keys[0]);
    $("mode").value = state.render.mode;
    const params = state.render.params;
    bands(params);
    $("time-key").value = state.timeKey || "";
    timeOptions();
    appliedExpression =
      state.render.mode === "compute"
        ? Object.fromEntries(
            Object.entries(params).filter(([key]) =>
              /^(expression|v[1-5])$/.test(key),
            ),
          )
        : undefined;
    showMode();
    setRange(
      "single",
      params.stretch_range ||
        params.r_range ||
        storedStyle(meta).stretch ||
        autoRange(meta),
    );
    for (const key of ["r", "g", "b"])
      setRange(key, params[key + "_range"] || [0, 1]);
    selectPalette(
      params.colormap ||
        (state.render.mode === "singleband" && storedStyle(meta).colormap) ||
        "",
    );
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
    $("color-correction").value =
      state.render.mode === "rgb" ? params.color_transform || "" : "";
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
  observationRequest.cancel();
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
      const { keys } = await client.keys();
      if (
        !Array.isArray(keys) ||
        keys.some(({ key }) => typeof key !== "string")
      )
        throw new Error("Invalid key discovery response.");
      nativeIds = undefined;
      discovery = {
        keys,
        page: 0,
        more: true,
        skipped: 0,
        layers: [],
        ids: new Set(),
      };
      await moreDatasets();
    } catch (error) {
      if (
        error.kind !== "http" ||
        error.status !== 400 ||
        client.profile !== "native"
      )
        throw error;
      discovery = undefined;
      nativeIds = (await client.nativeLayers()).layers;
    }
    await palettes;
    if (demo) demoScenes = await sceneDefaults;
    updateLayerAvailability();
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
      clearInspection();
      discardPendingTiles();
      tiles?.remove();
      tiles = active = selected = displayedLayer = renderedBounds = undefined;
      if (nativeUrl) URL.revokeObjectURL(nativeUrl);
      nativeUrl = nativeBlob = undefined;
      $("native-image").removeAttribute("src");
      $("image-url").hidden = $("legend").hidden = true;
      $("metadata").textContent = "";
      $("metadata-summary").replaceChildren();
      updateAttribution();
      $("header-layer").textContent = discovery?.more
        ? ""
        : "No browsable layers";
      $("notice").hidden = true;
      return;
    }
    let previous = layers().find((layer) => layer.id === displayedLayer?.id);
    if (
      refresh &&
      !previous &&
      discovery &&
      displayedLayer?.values &&
      discovery.keys.length === displayedLayer.keys.length &&
      discovery.keys.every(
        ({ key }, i) => displayedLayer.values[key] === displayedLayer.keys[i],
      )
    ) {
      previous = datasetLayer(displayedLayer.keys);
    }
    if (refresh && previous) {
      const channels = Object.fromEntries(
        channelKeys.map((key) => [key, $(key).value]),
      );
      await choose(previous, { fitView: false, preserveStyle: true, channels });
    } else if (location.hash && !nativeIds) await restore(location.hash);
    else if (demo && !nativeIds) await selectDemoScene(scenePicker.value);
    else await choose(previous || layers()[0]);
  } catch (error) {
    fail(error);
  }
}
function updateLayerAvailability() {
  const empty = !layers().length;
  $("share").hidden = !canShare || !!nativeIds || empty;
  $("share").disabled = empty || !!nativeIds;
  $("layer-controls").hidden = empty || !!nativeIds;
  $("tab-style").disabled = empty || !!nativeIds;
  $("tab-details").disabled = empty;
  $("fit").disabled = empty || !!nativeIds;
  $("inspect").disabled = empty;
  $("empty").hidden = !empty || !!discovery?.more;
}
$("refresh").onclick = async () => {
  $("refresh").disabled = true;
  try {
    await discover({ refresh: true });
  } finally {
    $("refresh").disabled = false;
  }
};
if (!demo) {
  document.querySelector(".brand").onclick = (event) => {
    event.preventDefault();
    tab("layers");
    fit();
  };
}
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
