/** Jest runs only the pure-TS core (no React Native). */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src/core'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: {
          strict: true,
          esModuleInterop: true,
          module: 'commonjs',
          moduleResolution: 'node',
          target: 'es2020',
          types: ['jest', 'node'],
          skipLibCheck: true,
        },
      },
    ],
  },
};
