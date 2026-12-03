// Builds the Hosptic design system in the open Figma file: variables, text and effect styles,
// a foundations page and a library of reusable components with variants.
// Every value comes from the product's code (app/globals.css, styles/showcase.css, components/ui).
// Run it once in a file. Plain JavaScript, no build step.

const LOGO_URL = "https://usehosptic.vercel.app/brand/hosptic-logo-768.png";

// ----------------------------------------------------------------------------- tokens
const COLORS = [
  ["color/brand/primary", "#FF6082", "Brand coral. Charts, highlights, the logo."],
  ["color/brand/rose", "#D94365", "Deep rose. Brand text and accents."],
  ["color/brand/cta", "#C2475F", "Primary buttons and panels. White text on it measures 4.8:1."],
  ["color/brand/cta-hover", "#AD3C53", "Primary button hover."],
  ["color/brand/blush", "#FFF0F3", "Soft tint for hover and selected states."],
  ["color/surface/canvas", "#F8F5F3", "Page background."],
  ["color/surface/card", "#FFFFFF", "Cards, windows, inputs."],
  ["color/surface/sidebar", "#FBF9F8", "App sidebar."],
  ["color/surface/sunken", "#F6F2F0", "Disabled fields, wells."],
  ["color/text/ink", "#252A34", "Primary text."],
  ["color/text/secondary", "#5A606C", "Secondary text."],
  ["color/text/muted", "#858B98", "Captions and hints."],
  ["color/text/on-cta", "#FFFFFF", "Text on brand red."],
  ["color/line/default", "#EAE5E3", "Borders and dividers."],
  ["color/line/strong", "#D9D2CF", "Input borders."],
  ["color/status/success", "#319B7A", "Success."],
  ["color/status/warning", "#B45309", "Warning."],
  ["color/chart/primary", "#3D4350", "Chart default series."],
  ["color/chart/secondary", "#CFC8C5", "Chart secondary series."],
];
const RADII = [["radius/sm", 6], ["radius/md", 10], ["radius/lg", 14], ["radius/xl", 18], ["radius/2xl", 20], ["radius/panel", 28], ["radius/full", 999]];
const SPACES = [["space/1", 4], ["space/2", 8], ["space/3", 12], ["space/4", 16], ["space/5", 20], ["space/6", 24], ["space/8", 32], ["space/10", 40], ["space/14", 56], ["space/20", 80]];

// [name, weight, size, line height %, letter spacing %]
const TEXT_STYLES = [
  ["Display/Hero 68", 800, 68, 106, -3.5],
  ["Display/Hero 56", 800, 56, 106, -3.5],
  ["Heading/H1 38", 800, 38, 112, -2.5],
  ["Heading/H2 30", 700, 30, 120, -2.2],
  ["Heading/H3 24", 700, 24, 125, -1.5],
  ["Figure/28", 700, 28, 115, -2],
  ["Title/Card 16", 700, 16, 140, -1],
  ["Body/Large 18", 500, 18, 160, 0],
  ["Body/Default 16", 400, 16, 160, 0],
  ["Body/Small 14.5", 400, 14.5, 155, 0],
  ["Label/Button 15", 600, 15, 120, 0],
  ["Caption/13", 500, 13, 140, 0],
  ["Brand/Wordmark 19", 800, 19, 100, -2],
];

const SHADOWS = [
  ["Shadow/Card", [[0, 1, 2, 0, 0.04], [0, 8, 24, -12, 0.12]]],
  ["Shadow/Window", [[0, 1, 2, 0, 0.06], [0, 12, 32, -8, 0.14], [0, 40, 90, -30, 0.22]]],
  ["Shadow/Showcase", [[0, 40, 90, -40, 0.35], [0, 12, 30, -18, 0.18]]],
];

// ----------------------------------------------------------------------------- helpers
const V = {}; // variables by name
const S = {}; // text styles by name
const E = {}; // effect styles by name
const FONT = { family: "Manrope", styles: {} };

const rgb = (h) => ({ r: parseInt(h.slice(1, 3), 16) / 255, g: parseInt(h.slice(3, 5), 16) / 255, b: parseInt(h.slice(5, 7), 16) / 255 });
const bound = (v) => figma.variables.setBoundVariableForPaint({ type: "SOLID", color: { r: 0, g: 0, b: 0 } }, "color", v);

function fill(node, name) { node.fills = name ? [bound(V[name])] : []; }
function stroke(node, name, weight) {
  node.strokes = [bound(V[name])];
  node.strokeWeight = weight || 1;
  node.strokeAlign = "INSIDE";
}
function radius(node, name) {
  for (const f of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"]) node.setBoundVariable(f, V[name]);
}
function pad(node, top, right, bottom, left) {
  node.setBoundVariable("paddingTop", V[top]);
  node.setBoundVariable("paddingRight", V[right]);
  node.setBoundVariable("paddingBottom", V[bottom]);
  node.setBoundVariable("paddingLeft", V[left]);
}
function gap(node, name) { node.setBoundVariable("itemSpacing", V[name]); }

function auto(name, direction, opts) {
  const f = figma.createFrame();
  f.name = name;
  f.layoutMode = direction;
  f.primaryAxisSizingMode = "AUTO";
  f.counterAxisSizingMode = "AUTO";
  f.fills = [];
  f.clipsContent = false;
  if (opts && opts.align) f.counterAxisAlignItems = opts.align;
  if (opts && opts.justify) f.primaryAxisAlignItems = opts.justify;
  return f;
}
function autoComponent(name, direction) {
  const c = figma.createComponent();
  c.name = name;
  c.layoutMode = direction;
  c.primaryAxisSizingMode = "AUTO";
  c.counterAxisSizingMode = "AUTO";
  c.fills = [];
  c.clipsContent = false;
  return c;
}

async function text(chars, styleName, colorName) {
  const t = figma.createText();
  t.fontName = { family: FONT.family, style: FONT.styles[S[styleName].weight] };
  t.characters = chars;
  await t.setTextStyleIdAsync(S[styleName].style.id);
  fill(t, colorName);
  return t;
}

function weightStyle(available, weight) {
  const names = { 400: "regular", 500: "medium", 600: "semibold", 700: "bold", 800: "extrabold" };
  const hit = available.find((s) => s.replace(/\s/g, "").toLowerCase() === names[weight]);
  if (!hit) throw new Error("Manrope " + names[weight] + " is not available in this Figma. Install Manrope from Google Fonts.");
  return hit;
}

// ----------------------------------------------------------------------------- build steps
async function loadFonts() {
  const fonts = await figma.listAvailableFontsAsync();
  const available = fonts.filter((f) => f.fontName.family === FONT.family).map((f) => f.fontName.style);
  if (!available.length) throw new Error("The Manrope font is not available in this Figma.");
  for (const w of [400, 500, 600, 700, 800]) {
    const style = weightStyle(available, w);
    FONT.styles[w] = style;
    await figma.loadFontAsync({ family: FONT.family, style });
  }
}

function buildVariables() {
  const collection = figma.variables.createVariableCollection("Hosptic / Tokens");
  const mode = collection.modes[0].modeId;
  collection.renameMode(mode, "Light");
  const scopeFor = (name) =>
    name.startsWith("color/text") ? ["TEXT_FILL"] : name.startsWith("color/line") ? ["STROKE_COLOR"] : ["FRAME_FILL", "SHAPE_FILL"];
  for (const [name, hex, description] of COLORS) {
    const v = figma.variables.createVariable(name, collection, "COLOR");
    v.setValueForMode(mode, rgb(hex));
    v.scopes = scopeFor(name);
    v.description = description;
    V[name] = v;
  }
  for (const [name, value] of RADII) {
    const v = figma.variables.createVariable(name, collection, "FLOAT");
    v.setValueForMode(mode, value);
    v.scopes = ["CORNER_RADIUS"];
    V[name] = v;
  }
  for (const [name, value] of SPACES) {
    const v = figma.variables.createVariable(name, collection, "FLOAT");
    v.setValueForMode(mode, value);
    v.scopes = ["GAP", "WIDTH_HEIGHT"];
    V[name] = v;
  }
}

function buildStyles() {
  for (const [name, weight, size, line, spacing] of TEXT_STYLES) {
    const style = figma.createTextStyle();
    style.name = name;
    style.fontName = { family: FONT.family, style: FONT.styles[weight] };
    style.fontSize = size;
    style.lineHeight = { unit: "PERCENT", value: line };
    style.letterSpacing = { unit: "PERCENT", value: spacing };
    S[name] = { style, weight };
  }
  for (const [name, layers] of SHADOWS) {
    const style = figma.createEffectStyle();
    style.name = name;
    style.effects = layers.map(([x, y, blur, spread, alpha]) => ({
      type: "DROP_SHADOW", color: { r: 37 / 255, g: 42 / 255, b: 52 / 255, a: alpha }, offset: { x, y }, radius: blur, spread, visible: true, blendMode: "NORMAL",
    }));
    E[name] = style;
  }
}

// ----------------------------------------------------------------------------- foundations page
async function buildFoundations(page) {
  await figma.setCurrentPageAsync(page);
  const root = auto("Foundations", "VERTICAL");
  root.itemSpacing = 96;
  pad(root, "space/20", "space/20", "space/20", "space/20");
  fill(root, "color/surface/canvas");
  root.x = 0; root.y = 0;
  page.appendChild(root);

  const section = async (title) => {
    const s = auto(title, "VERTICAL");
    s.itemSpacing = 28;
    s.appendChild(await text(title, "Heading/H2 30", "color/text/ink"));
    root.appendChild(s);
    return s;
  };

  // Colours
  const colors = await section("Colours");
  const groups = {};
  for (const [name, hex, description] of COLORS) {
    const g = name.split("/")[1];
    (groups[g] = groups[g] || []).push([name, hex, description]);
  }
  for (const g of Object.keys(groups)) {
    const row = auto("Colour group " + g, "HORIZONTAL");
    row.itemSpacing = 20;
    for (const [name, hex] of groups[g]) {
      const card = auto("Swatch " + name, "VERTICAL");
      card.itemSpacing = 10;
      const chip = figma.createRectangle();
      chip.resize(168, 88);
      fill(chip, name);
      stroke(chip, "color/line/default", 1);
      radius(chip, "radius/lg");
      card.appendChild(chip);
      card.appendChild(await text(name.replace("color/", ""), "Caption/13", "color/text/ink"));
      card.appendChild(await text(hex, "Caption/13", "color/text/muted"));
      row.appendChild(card);
    }
    colors.appendChild(row);
  }

  // Typography
  const type = await section("Typography");
  for (const [name] of TEXT_STYLES) {
    const row = auto("Type " + name, "HORIZONTAL", { align: "CENTER" });
    row.itemSpacing = 32;
    const label = await text(name, "Caption/13", "color/text/muted");
    label.resize(180, label.height);
    label.textAutoResize = "HEIGHT";
    row.appendChild(label);
    row.appendChild(await text(name.startsWith("Brand") ? "Hosptic" : "Turn healthcare data into better decisions", name, "color/text/ink"));
    type.appendChild(row);
  }

  // Radius and spacing
  const shapes = await section("Radius and spacing");
  const radiusRow = auto("Radius scale", "HORIZONTAL");
  radiusRow.itemSpacing = 24;
  for (const [name, value] of RADII) {
    const col = auto("Radius " + name, "VERTICAL");
    col.itemSpacing = 10;
    const box = figma.createRectangle();
    box.resize(96, 96);
    fill(box, "color/brand/blush");
    stroke(box, "color/brand/cta", 2);
    radius(box, name);
    col.appendChild(box);
    col.appendChild(await text(name + " " + value, "Caption/13", "color/text/secondary"));
    radiusRow.appendChild(col);
  }
  shapes.appendChild(radiusRow);
  const spaceRow = auto("Spacing scale", "HORIZONTAL", { align: "MAX" });
  spaceRow.itemSpacing = 24;
  for (const [name, value] of SPACES) {
    const col = auto("Space " + name, "VERTICAL", { align: "CENTER" });
    col.itemSpacing = 10;
    const bar = figma.createRectangle();
    bar.resize(value, value);
    fill(bar, "color/brand/cta");
    col.appendChild(bar);
    col.appendChild(await text(name + " " + value, "Caption/13", "color/text/secondary"));
    spaceRow.appendChild(col);
  }
  shapes.appendChild(spaceRow);

  // Shadows
  const effects = await section("Shadows");
  const shadowRow = auto("Shadow scale", "HORIZONTAL");
  shadowRow.itemSpacing = 56;
  for (const [name] of SHADOWS) {
    const col = auto("Shadow " + name, "VERTICAL");
    col.itemSpacing = 16;
    const card = figma.createFrame();
    card.resize(240, 140);
    fill(card, "color/surface/card");
    radius(card, "radius/xl");
    await card.setEffectStyleIdAsync(E[name].id);
    col.appendChild(card);
    col.appendChild(await text(name, "Caption/13", "color/text/secondary"));
    shadowRow.appendChild(col);
  }
  effects.appendChild(shadowRow);
  return root;
}

// ----------------------------------------------------------------------------- components
async function logoFill() {
  try {
    const image = await figma.createImageAsync(LOGO_URL);
    return { type: "IMAGE", imageHash: image.hash, scaleMode: "FIT" };
  } catch (e) {
    return null;
  }
}

function iconPlaceholder(size) {
  const c = figma.createComponent();
  c.name = "Icon/Placeholder " + size;
  c.resize(size, size);
  c.fills = [];
  stroke(c, "color/brand/cta", 2);
  radius(c, "radius/sm");
  c.description = "Swap for any icon. Hosptic uses simple outline icons in brand red.";
  return c;
}

function iconInstance(component, size) {
  const i = component.createInstance();
  i.resize(size, size);
  return i;
}

function setLayout(variants, columns, cellW, cellH) {
  variants.forEach((v, i) => { v.x = (i % columns) * cellW; v.y = Math.floor(i / columns) * cellH; });
}

async function buildButtons(parent) {
  const TYPES = ["Primary", "Secondary", "Outline", "Ghost"];
  const SIZES = [["Default", 48, "space/6"], ["Small", 40, "space/5"]];
  const STATES = ["Default", "Hover", "Disabled"];
  const variants = [];
  for (const type of TYPES) for (const [size, height, padName] of SIZES) for (const state of STATES) {
    const c = autoComponent(`Type=${type}, Size=${size}, State=${state}`, "HORIZONTAL");
    c.resize(120, height);
    c.primaryAxisSizingMode = "AUTO";
    c.counterAxisSizingMode = "FIXED";
    c.primaryAxisAlignItems = "CENTER";
    c.counterAxisAlignItems = "CENTER";
    pad(c, "space/1", padName, "space/1", padName);
    gap(c, "space/2");
    radius(c, "radius/full");
    const hover = state === "Hover";
    let textColor = "color/text/ink";
    if (type === "Primary") { fill(c, hover ? "color/brand/cta-hover" : "color/brand/cta"); textColor = "color/text/on-cta"; }
    else if (type === "Secondary") { fill(c, hover ? "color/brand/blush" : "color/surface/card"); stroke(c, hover ? "color/brand/primary" : "color/line/default", 1); }
    else if (type === "Outline") { fill(c, hover ? "color/brand/blush" : "color/surface/card"); stroke(c, "color/brand/cta", 1); textColor = "color/brand/cta"; }
    else { fill(c, null); textColor = hover ? "color/text/ink" : "color/text/secondary"; }
    if (state === "Disabled") c.opacity = 0.45;
    c.appendChild(await text("Get Started", "Label/Button 15", textColor));
    variants.push(c);
  }
  setLayout(variants, 3, 240, 90);
  const set = figma.combineAsVariants(variants, parent);
  set.name = "Button";
  set.description = "Pill button. Primary is the brand red with white text. Use one primary per view.";
  const key = set.addComponentProperty("Label", "TEXT", "Get Started");
  for (const v of variants) v.findOne((n) => n.type === "TEXT").componentPropertyReferences = { characters: key };
  return set;
}

async function buildInputs(parent) {
  const STATES = ["Default", "Focus", "Error", "Disabled"];
  const variants = [];
  for (const state of STATES) {
    const c = autoComponent("State=" + state, "VERTICAL");
    c.resize(320, 100);
    c.counterAxisSizingMode = "FIXED";
    c.primaryAxisSizingMode = "AUTO";
    gap(c, "space/2");
    const label = await text("Work email", "Caption/13", "color/text/ink");
    c.appendChild(label);
    const value = await text("name@hospital.org", "Body/Small 14.5", state === "Disabled" ? "color/text/muted" : "color/text/ink");
    const fieldFrame = figma.createFrame();
    fieldFrame.name = "Field";
    fieldFrame.layoutMode = "HORIZONTAL";
    fieldFrame.primaryAxisSizingMode = "FIXED";
    fieldFrame.counterAxisSizingMode = "FIXED";
    fieldFrame.counterAxisAlignItems = "CENTER";
    fieldFrame.resize(320, 44);
    pad(fieldFrame, "space/1", "space/3", "space/1", "space/3");
    radius(fieldFrame, "radius/md");
    fill(fieldFrame, state === "Disabled" ? "color/surface/sunken" : "color/surface/card");
    if (state === "Focus") stroke(fieldFrame, "color/brand/cta", 2);
    else if (state === "Error") stroke(fieldFrame, "color/brand/rose", 2);
    else stroke(fieldFrame, "color/line/strong", 1);
    fieldFrame.appendChild(value);
    c.appendChild(fieldFrame);
    fieldFrame.layoutSizingHorizontal = "FILL";
    c.appendChild(await text(state === "Error" ? "Enter a valid email address." : "Use the address your organisation gave you.", "Caption/13", state === "Error" ? "color/brand/rose" : "color/text/muted"));
    variants.push(c);
  }
  setLayout(variants, 4, 380, 150);
  const set = figma.combineAsVariants(variants, parent);
  set.name = "Input field";
  set.description = "Label, field and hint. Focus uses a 2 px brand red ring. Errors use deep rose.";
  const labelKey = set.addComponentProperty("Label", "TEXT", "Work email");
  const valueKey = set.addComponentProperty("Value", "TEXT", "name@hospital.org");
  for (const v of variants) {
    const texts = v.findAll((n) => n.type === "TEXT");
    texts[0].componentPropertyReferences = { characters: labelKey };
    texts[1].componentPropertyReferences = { characters: valueKey };
  }
  return set;
}

async function buildBadges(parent) {
  const TONES = [["Neutral", "color/text/muted", "color/text/secondary"], ["OK", "color/status/success", "color/text/secondary"], ["Warning", "color/status/warning", "color/text/secondary"], ["Critical", "color/brand/primary", "color/brand/rose"]];
  const variants = [];
  for (const [tone, dot, label] of TONES) {
    const c = autoComponent("Tone=" + tone, "HORIZONTAL");
    c.counterAxisAlignItems = "CENTER";
    gap(c, "space/2");
    const d = figma.createEllipse();
    d.resize(6, 6);
    fill(d, dot);
    c.appendChild(d);
    c.appendChild(await text("8 quality notes", "Caption/13", label));
    variants.push(c);
  }
  setLayout(variants, 4, 200, 40);
  const set = figma.combineAsVariants(variants, parent);
  set.name = "Quality tag";
  set.description = "Status text with a dot. Colour is never the only signal: the text says what it means.";
  const key = set.addComponentProperty("Label", "TEXT", "8 quality notes");
  for (const v of variants) v.findOne((n) => n.type === "TEXT").componentPropertyReferences = { characters: key };
  return set;
}

async function buildNavLinks(parent) {
  const variants = [];
  for (const state of ["Default", "Hover", "Active"]) {
    const c = autoComponent("State=" + state, "HORIZONTAL");
    c.primaryAxisAlignItems = "CENTER";
    c.counterAxisAlignItems = "CENTER";
    pad(c, "space/2", "space/4", "space/2", "space/4");
    radius(c, "radius/full");
    fill(c, state === "Default" ? null : "color/brand/blush");
    c.appendChild(await text("How it works", "Label/Button 15", state === "Default" ? "color/text/ink" : "color/brand/cta"));
    variants.push(c);
  }
  setLayout(variants, 3, 200, 60);
  const set = figma.combineAsVariants(variants, parent);
  set.name = "Nav link";
  const key = set.addComponentProperty("Label", "TEXT", "How it works");
  for (const v of variants) v.findOne((n) => n.type === "TEXT").componentPropertyReferences = { characters: key };
  return set;
}

async function buildLogo(parent) {
  const c = autoComponent("Logo lockup", "HORIZONTAL");
  c.counterAxisAlignItems = "CENTER";
  gap(c, "space/3");
  const mark = figma.createRectangle();
  mark.name = "Hosptic mark";
  mark.resize(42, 28);
  const paint = await logoFill();
  if (paint) mark.fills = [paint]; else fill(mark, "color/brand/primary");
  c.appendChild(mark);
  c.appendChild(await text("Hosptic", "Brand/Wordmark 19", "color/brand/rose"));
  c.description = "The official mark with the wordmark in deep rose. Use the mark exactly as supplied.";
  parent.appendChild(c);
  return c;
}

async function buildCards(parent, icon) {
  // Step card
  const step = autoComponent("Step card", "VERTICAL");
  step.resize(320, 100);
  step.counterAxisSizingMode = "FIXED";
  step.primaryAxisSizingMode = "AUTO";
  pad(step, "space/5", "space/5", "space/5", "space/5");
  gap(step, "space/3");
  radius(step, "radius/xl");
  fill(step, "color/surface/card");
  const stepIcon = iconInstance(icon, 26);
  step.appendChild(stepIcon);
  step.appendChild(await text("Upload dataset", "Title/Card 16", "color/text/ink"));
  const desc = await text("Add a CSV or Excel file. Hosptic profiles every column and flags quality issues.", "Body/Small 14.5", "color/text/secondary");
  step.appendChild(desc);
  desc.textAutoResize = "HEIGHT";
  desc.layoutSizingHorizontal = "FILL";
  step.description = "White card for the three steps on the red panel.";
  const iconKey = step.addComponentProperty("Icon", "INSTANCE_SWAP", icon.id);
  stepIcon.componentPropertyReferences = { mainComponent: iconKey };
  const titleKey = step.addComponentProperty("Title", "TEXT", "Upload dataset");
  const descKey = step.addComponentProperty("Description", "TEXT", "Add a CSV or Excel file. Hosptic profiles every column and flags quality issues.");
  const texts = step.findAll((n) => n.type === "TEXT");
  texts[0].componentPropertyReferences = { characters: titleKey };
  texts[1].componentPropertyReferences = { characters: descKey };
  parent.appendChild(step);

  // Stat card
  const stat = autoComponent("Stat card", "VERTICAL");
  stat.resize(300, 100);
  stat.counterAxisSizingMode = "FIXED";
  stat.primaryAxisSizingMode = "AUTO";
  pad(stat, "space/4", "space/5", "space/4", "space/5");
  gap(stat, "space/1");
  radius(stat, "radius/lg");
  fill(stat, "color/surface/card");
  stroke(stat, "color/line/default", 1);
  stat.appendChild(await text("Datasets", "Caption/13", "color/text/secondary"));
  stat.appendChild(await text("1", "Figure/28", "color/text/ink"));
  stat.appendChild(await text("1,200 rows in ready datasets", "Caption/13", "color/text/muted"));
  stat.description = "A single figure on Home, with its label and a note.";
  const labelKey = stat.addComponentProperty("Label", "TEXT", "Datasets");
  const valueKey = stat.addComponentProperty("Value", "TEXT", "1");
  const noteKey = stat.addComponentProperty("Note", "TEXT", "1,200 rows in ready datasets");
  const st = stat.findAll((n) => n.type === "TEXT");
  st[0].componentPropertyReferences = { characters: labelKey };
  st[1].componentPropertyReferences = { characters: valueKey };
  st[2].componentPropertyReferences = { characters: noteKey };
  parent.appendChild(stat);
  return [step, stat];
}

async function buildFeatureItems(parent, icon) {
  const variants = [];
  for (const tone of ["On red", "On light"]) {
    const c = autoComponent("Tone=" + tone, "HORIZONTAL");
    c.resize(420, 60);
    c.counterAxisSizingMode = "AUTO";
    c.primaryAxisSizingMode = "FIXED";
    c.counterAxisAlignItems = "MIN";
    gap(c, "space/4");
    if (tone === "On red") { fill(c, "color/brand/cta"); pad(c, "space/4", "space/4", "space/4", "space/4"); radius(c, "radius/lg"); }
    const i = iconInstance(icon, 24);
    c.appendChild(i);
    const col = auto("Text", "VERTICAL");
    gap(col, "space/1");
    const onRed = tone === "On red";
    col.appendChild(await text("Natural-language analysis", "Title/Card 16", onRed ? "color/text/on-cta" : "color/text/ink"));
    const d = await text("Hosptic picks a suitable statistical test and runs it on your rows.", "Body/Small 14.5", onRed ? "color/text/on-cta" : "color/text/secondary");
    col.appendChild(d);
    d.textAutoResize = "HEIGHT";
    c.appendChild(col);
    col.layoutSizingHorizontal = "FILL";
    d.layoutSizingHorizontal = "FILL";
    variants.push(c);
  }
  setLayout(variants, 2, 480, 120);
  const set = figma.combineAsVariants(variants, parent);
  set.name = "Feature item";
  set.description = "Icon, title and one line of text. On red panels the text is white.";
  const titleKey = set.addComponentProperty("Title", "TEXT", "Natural-language analysis");
  const descKey = set.addComponentProperty("Description", "TEXT", "Hosptic picks a suitable statistical test and runs it on your rows.");
  for (const v of variants) {
    const t = v.findAll((n) => n.type === "TEXT");
    t[0].componentPropertyReferences = { characters: titleKey };
    t[1].componentPropertyReferences = { characters: descKey };
  }
  return set;
}

async function buildPanel(parent) {
  const c = autoComponent("Red panel", "VERTICAL");
  c.resize(1100, 300);
  c.counterAxisSizingMode = "FIXED";
  c.primaryAxisSizingMode = "AUTO";
  pad(c, "space/14", "space/14", "space/14", "space/14");
  gap(c, "space/4");
  radius(c, "radius/panel");
  fill(c, "color/brand/cta");
  const title = await text("From your data to clear answers in three steps", "Heading/H1 38", "color/text/on-cta");
  c.appendChild(title);
  title.textAutoResize = "HEIGHT";
  title.layoutSizingHorizontal = "FILL";
  const desc = await text("Upload your hospital data, ask questions in plain language and get statistics you can check.", "Body/Default 16", "color/text/on-cta");
  c.appendChild(desc);
  desc.textAutoResize = "HEIGHT";
  desc.layoutSizingHorizontal = "FILL";
  const slot = auto("Slot", "HORIZONTAL");
  slot.resize(300, 140);
  slot.primaryAxisSizingMode = "FIXED";
  slot.counterAxisSizingMode = "FIXED";
  slot.itemSpacing = 16;
  c.appendChild(slot);
  slot.layoutSizingHorizontal = "FILL";
  c.description = "Brand red panel with white text. Put step cards or a feature list in the slot.";
  const titleKey = c.addComponentProperty("Title", "TEXT", "From your data to clear answers in three steps");
  const descKey = c.addComponentProperty("Description", "TEXT", "Upload your hospital data, ask questions in plain language and get statistics you can check.");
  title.componentPropertyReferences = { characters: titleKey };
  desc.componentPropertyReferences = { characters: descKey };
  parent.appendChild(c);
  return c;
}

async function buildFooter(parent, logo) {
  const c = autoComponent("Footer card", "HORIZONTAL");
  c.resize(1200, 72);
  c.primaryAxisSizingMode = "FIXED";
  c.counterAxisSizingMode = "AUTO";
  c.primaryAxisAlignItems = "SPACE_BETWEEN";
  c.counterAxisAlignItems = "CENTER";
  pad(c, "space/5", "space/8", "space/5", "space/8");
  radius(c, "radius/2xl");
  fill(c, "color/surface/card");
  stroke(c, "color/line/default", 1);
  c.appendChild(logo.createInstance());
  const links = auto("Links", "HORIZONTAL", { align: "CENTER" });
  links.itemSpacing = 28;
  for (const l of ["Product", "How it works", "Security", "Sign In", "Create account"]) links.appendChild(await text(l, "Body/Small 14.5", "color/text/secondary"));
  c.appendChild(links);
  c.appendChild(await text("© 2026 Hosptic. All rights reserved.", "Body/Small 14.5", "color/text/secondary"));
  c.description = "The landing page footer. It sits on the illustrated footer scene.";
  parent.appendChild(c);
  return c;
}

async function buildSidebarItems(parent, icon) {
  const variants = [];
  for (const state of ["Default", "Active"]) {
    const c = autoComponent("State=" + state, "HORIZONTAL");
    c.resize(232, 36);
    c.primaryAxisSizingMode = "FIXED";
    c.counterAxisSizingMode = "FIXED";
    c.counterAxisAlignItems = "CENTER";
    pad(c, "space/1", "space/3", "space/1", "space/3");
    gap(c, "space/3");
    radius(c, "radius/sm");
    if (state === "Active") { fill(c, "color/surface/card"); stroke(c, "color/line/default", 1); } else fill(c, null);
    c.appendChild(iconInstance(icon, 16));
    c.appendChild(await text("Datasets", "Body/Small 14.5", state === "Active" ? "color/text/ink" : "color/text/secondary"));
    variants.push(c);
  }
  setLayout(variants, 2, 280, 60);
  const set = figma.combineAsVariants(variants, parent);
  set.name = "Sidebar item";
  set.description = "A link in the workspace sidebar. The active page has a white card and a border.";
  const key = set.addComponentProperty("Label", "TEXT", "Datasets");
  for (const v of variants) v.findOne((n) => n.type === "TEXT").componentPropertyReferences = { characters: key };
  return set;
}

async function buildComponentsPage(page) {
  await figma.setCurrentPageAsync(page);
  const root = auto("Components", "VERTICAL");
  root.itemSpacing = 96;
  pad(root, "space/20", "space/20", "space/20", "space/20");
  fill(root, "color/surface/canvas");
  page.appendChild(root);

  const section = async (title, note) => {
    const s = auto(title, "VERTICAL");
    s.itemSpacing = 20;
    s.appendChild(await text(title, "Heading/H3 24", "color/text/ink"));
    s.appendChild(await text(note, "Body/Small 14.5", "color/text/secondary"));
    root.appendChild(s);
    return s;
  };

  const iconSec = await section("Icon placeholder", "Swap it for an outline icon. Used inside cards, feature items and the sidebar.");
  const icon = iconPlaceholder(26);
  iconSec.appendChild(icon);
  const logoSec = await section("Logo", "The logo lockup used in the header, footer and sign-in pages.");
  const logo = await buildLogo(logoSec);
  await buildButtons(await section("Buttons", "Four types, two sizes and three states. One primary button per view."));
  await buildInputs(await section("Input field", "Label, field and hint, with focus, error and disabled states."));
  await buildBadges(await section("Quality tag", "Status as text with a dot."));
  await buildNavLinks(await section("Nav link", "Landing page navigation."));
  const cardSec = await section("Cards", "The step card sits on the red panel. The stat card is used on Home.");
  const row = auto("Cards row", "HORIZONTAL", { align: "MIN" });
  row.itemSpacing = 32;
  cardSec.appendChild(row);
  await buildCards(row, icon);
  await buildFeatureItems(await section("Feature item", "Icon, title and one line. White on red panels, ink on light."), icon);
  await buildPanel(await section("Red panel", "A full-width brand red panel with a slot for cards or a list."));
  await buildFooter(await section("Footer card", "The landing page footer content."), logo);
  await buildSidebarItems(await section("Sidebar item", "Default and active."), icon);
  return root;
}

async function buildCover(page) {
  await figma.setCurrentPageAsync(page);
  const f = auto("Cover", "VERTICAL");
  f.itemSpacing = 24;
  pad(f, "space/20", "space/20", "space/20", "space/20");
  fill(f, "color/surface/canvas");
  f.appendChild(await text("Hosptic design system", "Display/Hero 56", "color/brand/rose"));
  f.appendChild(await text("Tokens, text styles and reusable components for the Hosptic landing page and workspace.", "Body/Large 18", "color/text/secondary"));
  f.appendChild(await text("Pages: Foundations, Components. Source of truth: the product code.", "Body/Default 16", "color/text/muted"));
  page.appendChild(f);
}

// ----------------------------------------------------------------------------- run
async function main() {
  const existing = await figma.variables.getLocalVariableCollectionsAsync();
  if (existing.some((c) => c.name === "Hosptic / Tokens")) {
    figma.closePlugin("The Hosptic design system is already in this file. Delete its pages and the Hosptic / Tokens collection to run it again.");
    return;
  }
  await loadFonts();
  buildVariables();
  buildStyles();
  const cover = figma.root.children[0];
  cover.name = "Cover";
  const foundations = figma.createPage();
  foundations.name = "Foundations";
  const components = figma.createPage();
  components.name = "Components";
  await buildCover(cover);
  await buildFoundations(foundations);
  await buildComponentsPage(components);
  await figma.setCurrentPageAsync(components);
  figma.closePlugin("Hosptic design system added: " + COLORS.length + " colours, " + TEXT_STYLES.length + " text styles, 3 shadows and the component library.");
}

main().catch((e) => figma.closePlugin("Hosptic design system failed: " + (e && e.message ? e.message : e)));
