declare module 'libheif-js/wasm-bundle' {
  const heif: { HeifDecoder: new () => { decode(data: Uint8Array): { get_width(): number; get_height(): number; display(into: { data: Uint8ClampedArray; width: number; height: number }, done: (result: unknown) => void): void }[] } }
  export default heif
}
