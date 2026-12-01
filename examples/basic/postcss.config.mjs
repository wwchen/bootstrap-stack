// Tailwind 4 runs as a PostCSS plugin; `src/app/globals.css` imports the stack's layer order first.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
