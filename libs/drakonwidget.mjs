// ESM entry point. Re-exports the CommonJS bundle so both formats share one instance.
import createDrakonWidget from "./drakonwidget.js";

export { createDrakonWidget };
export default createDrakonWidget;
