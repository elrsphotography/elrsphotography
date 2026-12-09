/** Stock Tailwind (no customisation) for gallery.html, admin.html, login.html. */
module.exports = {
  content: [
    './app/templates/gallery.html',
    './app/templates/admin.html',
    './app/templates/login.html',
    './app/static/js/gallery.js',
  ],
  darkMode: 'class',   // was set inline on each page via tailwind.config
  theme: { extend: {} },
  plugins: [],
};
