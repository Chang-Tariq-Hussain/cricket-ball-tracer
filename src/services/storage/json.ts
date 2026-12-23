import { File, type Directory } from 'expo-file-system';

/** Write then rename, so an interrupted write never leaves half a file in place. */
export async function writeJson(directory: Directory, name: string, value: unknown): Promise<void> {
  const temporary = new File(directory, `${name}.tmp`);
  if (temporary.exists) temporary.delete();
  temporary.create();
  temporary.write(JSON.stringify(value));
  const target = new File(directory, name);
  if (target.exists) target.delete();
  await temporary.move(target);
}

/** null when the file is missing or unreadable. */
export async function readJson<T>(file: File): Promise<T | null> {
  if (!file.exists) return null;
  try {
    return JSON.parse(await file.text()) as T;
  } catch {
    return null;
  }
}
