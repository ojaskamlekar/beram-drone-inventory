import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef7f2',
          100: '#d5ece0',
          200: '#aedac4',
          300: '#7bc1a1',
          400: '#4aa37d',
          500: '#2d8662',
          600: '#1f6a4d',
          700: '#164b35',
          800: '#133d2c',
          900: '#0f2f23',
          950: '#071b14',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
