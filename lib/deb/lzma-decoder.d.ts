declare const lzmaDecoder: {
  LZMA: {
    decompress: (byteArray: number[]) => number[] | string;
  };
};
export default lzmaDecoder;
