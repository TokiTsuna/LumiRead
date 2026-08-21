export type InstallerMode = 'dmg' | 'pkg';

export type PkgStep =
  | 'intro'
  | 'license'
  | 'destination'
  | 'options'
  | 'installing'
  | 'complete';

export interface InstallerOptions {
  installPath: string;
  createDesktopShortcut: boolean;
  createStartMenuShortcut: boolean;
  associateMarkdown: boolean;
  associateEpub: boolean;
  associateTxt: boolean;
  launchAfterInstall: boolean;
}
