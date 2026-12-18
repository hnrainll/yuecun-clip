export default {
  build: {
    emptyOutDir: false,
    lib: {
      entry: "tests/reading.test.ts",
      formats: ["iife"],
      name: "reading",
      fileName: () => "test.js",
    },
  },
};
