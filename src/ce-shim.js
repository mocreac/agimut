/* Custom elements inside an MV3 content script.
 *
 * Chrome gives isolated worlds `window.customElements === null`, so UI SDK's
 * web components cannot register there. The @webcomponents polyfill installs
 * a registry that lives only in this isolated world: the page never sees the
 * definitions, the element classes or their `api` controllers.
 *
 * Two gaps of the polyfill are closed here:
 * - `attachInternals()` throws for polyfilled elements. UI SDK's
 *   form-associated parts (color picker, slider, switch, number input) call
 *   it in their constructor; Agimut never submits forms, so they get an inert
 *   ElementInternals stand-in.
 * - `replaceChildren()` is not patched, so children inserted through it would
 *   never upgrade. It is re-expressed with the patched removeChild / append.
 *
 * Where `customElements` works (the test harness, a future Chrome), nothing
 * is patched and the native registry is used.
 */
import '@webcomponents/custom-elements/custom-elements.min.js';

const registry = window.customElements;
export const polyfilled = !!(registry && registry.polyfillWrapFlushCallback);

if (polyfilled) {
  const proto = window.HTMLElement.prototype;
  const validity = {
    valid: true, valueMissing: false, typeMismatch: false, patternMismatch: false, tooLong: false,
    tooShort: false, rangeUnderflow: false, rangeOverflow: false, stepMismatch: false,
    badInput: false, customError: false,
  };
  proto.attachInternals = function () {
    return {
      form: null,
      labels: [],
      states: new Set(),
      validity,
      validationMessage: '',
      willValidate: false,
      shadowRoot: null,
      setFormValue() {},
      setValidity() {},
      checkValidity() { return true; },
      reportValidity() { return true; },
    };
  };

  const replaceChildren = function (...nodes) {
    while (this.firstChild) this.removeChild(this.firstChild);
    if (nodes.length) this.append(...nodes);
  };
  [window.Element, window.DocumentFragment, window.Document].forEach((C) => {
    if (C && C.prototype && 'replaceChildren' in C.prototype) {
      Object.defineProperty(C.prototype, 'replaceChildren', { configurable: true, writable: true, value: replaceChildren });
    }
  });
}
