import { registerRootComponent } from 'expo';
import { openLedger } from './src/db/client.ts';

function App() {
  return null;
}

registerRootComponent(App);

openLedger().catch((error: unknown) => {
  console.error('Paisalog could not initialize its local ledger.', error);
});
