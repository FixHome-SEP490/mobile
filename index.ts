import { registerRootComponent } from 'expo';

import App from './App';
// The background position task must be defined before React mounts, or a background wake-up finds no task.
import './src/features/order-flow/technician/background-location-task';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
