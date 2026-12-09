/** Config moved verbatim from the inline <script> in landing.html. */
module.exports = {
  darkMode: 'class',
  content: [
    './app/templates/landing.html',
    './app/static/js/script.js',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'sans-serif'],
        serif: ['Playfair Display', 'serif'],
      },
      colors: {
        mono: {
          100: '#f5f5f5',
          300: '#cccccc',
          500: '#808080',
          700: '#333333',
          900: '#1a1a1a',
          black: '#0a0a0a',
          white: '#ffffff',
        },
      },
      letterSpacing: { 'widest-xl': '0.3em' },
    },
  },
  plugins: [],
};
