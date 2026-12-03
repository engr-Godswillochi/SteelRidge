import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.steelridge.game',
  appName: 'Steel Ridge',
  webDir: 'dist',
  android: {
    // Shown behind the game while it loads
    backgroundColor: '#12150e',
  },
};

export default config;
