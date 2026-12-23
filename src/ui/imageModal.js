import { svgUrl, treeSvg } from "../lib/treeImage.js";
import { icon } from "./dom.js";
import { openModal } from "./modal.js";
import { selectField } from "./select.js";

/** Resolves with { image, format: "png" | "svg" }. */
export function showTreeImage(tree, dark) {
  let image;
  let format = "png";
  return openModal({
    title: "Save as image",
    confirm: "Save PNG",
    wide: true,
    extra: `<button type="button" class="btn" data-svg>${icon("save")} Save SVG</button>`,
    body: `
      <div class="row options">
        <div class="option">Theme
          ${selectField({
            name: "theme", label: "Theme", value: dark ? "dark" : "light",
            options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }],
          })}
        </div>
        <div class="option">Levels
          ${selectField({
            name: "depth", label: "Levels", value: 0,
            options: [{ value: 0, label: "All" }, ...[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))],
          })}
        </div>
        <label class="check"><input type="checkbox" name="folders" /> <span>Folders only</span></label>
      </div>
      <div class="image-preview"><img alt="Preview of the image" /></div>`,
    setup: (el) => {
      const form = el.querySelector("form");
      const render = () => {
        image = treeSvg(tree, {
          theme: form.elements.theme.value,
          depth: Number(form.elements.depth.value),
          foldersOnly: form.elements.folders.checked,
        });
        el.querySelector("img").src = svgUrl(image.svg);
      };
      form.addEventListener("change", render);
      el.querySelector("[data-svg]").addEventListener("click", () => {
        format = "svg";
        form.requestSubmit();
      });
      render();
    },
    submit: () => ({ image, format }),
  });
}
