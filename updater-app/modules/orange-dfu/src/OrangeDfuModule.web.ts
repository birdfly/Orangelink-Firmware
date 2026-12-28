import { registerWebModule, NativeModule } from 'expo';

import { OrangeDfuModuleEvents } from './OrangeDfu.types';

// OrangeDfuModule is not available on the web platform.
class OrangeDfuModule extends NativeModule<OrangeDfuModuleEvents> {}

export default registerWebModule(OrangeDfuModule, 'OrangeDfuModule');
