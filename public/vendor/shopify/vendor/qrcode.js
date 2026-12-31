/* Demo stand-in for Shopify's vendor/qrcode.js (window.QRCode), which only loads on a real store.
   It draws a labelled placeholder the size the theme asks for, so the gift card layout can be checked. */
(function () {
  window.QRCode = function QRCode(element, options) {
    var size = (options && options.width) || 120;
    var box = document.createElement('div');
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', (options && options.imageAltText) || 'QR code');
    box.style.cssText =
      'display:grid;place-items:center;width:' + size + 'px;height:' + size + 'px;border:2px dashed currentColor;' +
      'font:500 11px/1.3 system-ui,sans-serif;text-align:center;padding:8px;box-sizing:border-box';
    box.textContent = 'QR code drawn by Shopify on a real store';
    element.appendChild(box);
  };
})();
