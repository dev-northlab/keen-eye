/** package.json version without a zero patch ("1.0"), injected by Vite. */
declare const __APP_VERSION__: string

interface ImportMetaEnv {
  /** "1" builds the developer mode in (`npm run android:apk`, the Pages build); store builds leave it out. */
  readonly VITE_DEVELOPER?: string
}
