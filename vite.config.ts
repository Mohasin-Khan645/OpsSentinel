import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const stagingConfigurationKeys = [
  'VITE_API_BASE_URL',
  'VITE_COGNITO_USER_POOL_ID',
  'VITE_COGNITO_CLIENT_ID',
  'VITE_COGNITO_DOMAIN',
  'VITE_COGNITO_REDIRECT_SIGN_IN',
  'VITE_COGNITO_REDIRECT_SIGN_OUT',
  'VITE_COGNITO_REGION',
  'VITE_DEMO_ADMIN_NAME',
  'VITE_DEMO_ADMIN_EMAIL',
  'VITE_DEMO_ADMIN_PASSWORD',
];

const challengeConfigurationKeys = [
  'VITE_DEMO_ADMIN_NAME',
  'VITE_DEMO_ADMIN_EMAIL',
  'VITE_DEMO_ADMIN_PASSWORD',
];

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, process.cwd(), 'VITE_');

  if (mode === 'staging') {
    const missingKeys = stagingConfigurationKeys.filter((key) => !environment[key]?.trim());
    const incorrectValues = [
      environment.VITE_DATA_MODE?.trim() !== 'aws' && 'VITE_DATA_MODE=aws',
      environment.VITE_AUTH_MODE?.trim() !== 'cognito' && 'VITE_AUTH_MODE=cognito',
    ].filter(Boolean);

    if (missingKeys.length > 0 || incorrectValues.length > 0) {
      const requirements = [...incorrectValues, ...missingKeys];
      throw new Error(
        `Staging build configuration is incomplete or unsafe: ${requirements.join(', ')}.`,
      );
    }
  }

  if (mode === 'challenge') {
    const missingKeys = challengeConfigurationKeys.filter((key) => !environment[key]?.trim());
    const incorrectValues = [
      environment.VITE_DATA_MODE?.trim() !== 'demo' && 'VITE_DATA_MODE=demo',
      environment.VITE_AUTH_MODE?.trim() !== 'local-demo' && 'VITE_AUTH_MODE=local-demo',
      Boolean(environment.VITE_API_BASE_URL?.trim()) && 'VITE_API_BASE_URL must be empty',
    ].filter(Boolean);

    if (missingKeys.length > 0 || incorrectValues.length > 0) {
      const requirements = [...incorrectValues, ...missingKeys];
      throw new Error(
        `Challenge build configuration is incomplete or unsafe: ${requirements.join(', ')}.`,
      );
    }
  }

  return {
    plugins: [react()],
  };
});
