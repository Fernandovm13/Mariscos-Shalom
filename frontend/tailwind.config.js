/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        shalom: {
          obsidian: '#0b2229',
          deep: '#0d313b',
          dark: '#0f171c',
          cyan: '#0cb6e0',
          'cyan-dark': '#0284a8',
          orange: '#f25c19',
          lime: '#7dc832',
          'lime-soft': '#e5f6df',
          amber: '#fde68a',
          'amber-soft': '#fff3c4',
          surface: '#f2f7f8',
        },
      },
    },
  },
  plugins: [],
};
