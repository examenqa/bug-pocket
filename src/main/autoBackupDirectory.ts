import { mkdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';

function isInside(directory: string, candidate: string): boolean {
  const fromDirectory = relative(directory, candidate);
  return !isAbsolute(fromDirectory) && fromDirectory !== '..' && !fromDirectory.startsWith(`..${sep}`);
}

export async function prepareAutoBackupDirectory(
  directory: string,
  defaultDirectory: string,
  chosenDirectory: string | undefined,
  protectedDirectories: string[]
): Promise<string> {
  if (directory !== defaultDirectory && directory !== chosenDirectory) {
    throw new Error('Choose the automatic backup folder using the folder picker.');
  }
  const roots = await Promise.all(protectedDirectories.map(path => realpath(path)));
  const assertExternal = (candidate: string): void => {
    if (roots.some(root => isInside(root, candidate))) {
      throw new Error('Choose a backup folder outside the Bug Pocket installation and data folders.');
    }
  };
  assertExternal(directory);
  if (directory === defaultDirectory) await mkdir(directory, { recursive: true });
  const resolved = await realpath(directory);
  assertExternal(resolved);
  if (!(await stat(resolved)).isDirectory()) throw new Error('Choose a folder for automatic backups.');
  return resolved;
}
