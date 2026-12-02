export async function withLocalReadDeadline<T>(read: Promise<T>, timeoutMs = 8000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('La lectura de este equipo esta tardando demasiado. Tus datos no se han borrado.')), timeoutMs);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
