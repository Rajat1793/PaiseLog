import type { ConfigContext } from 'expo/config';

export default function configureApp({ config }: ConfigContext) {
  if (process.env.PAISALOG_PREVIEW !== '1') return config;
  return {
    ...config,
    name: 'Paisalog Preview',
    android: { ...config.android, package: 'app.paisalog.preview' },
  };
}
