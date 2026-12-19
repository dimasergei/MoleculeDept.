# Raw HTML audit and proposed change
The production baseline delivered titles, H1, size/price information and supplier documentation for BPC-157, Tirzepatide and Retatrutide before JavaScript. The Testing hub already delivered original report links; the molarity calculator delivered formulas, a worked example and FAQs. Calculator output still correctly requires interaction.
 
The homepage catalog instead delivered paired price data attributes and depended on JavaScript to populate the visible price text.
 
```diff
   price.dataset.usd=a.text;
   price.dataset.cad=b.text;
+  // Serve the U.S. quote label without JS; the existing locale controller
+  // replaces it when a Canadian display preference or detection applies.
+  price.textContent=a.text;
+  price.removeAttribute('aria-busy');
```
 
The calculator and report pages do not require a checkout price. The homepage hero already preloads its selected first asset; both observed startup script tags are modules (deferred by HTML semantics). Several images do not use width/height attributes, which is a layout-shift risk only if the CSS does not reserve a box. No measured field CWV regression was established here; no blind preload or script-order changes.
