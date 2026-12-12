import { expect, test } from "bun:test";
import { pickEncoding } from "./appBundle";

test("pickEncoding: brotli, else gzip, else identity; q=0 refuses", () => {
  expect(pickEncoding("gzip, deflate, br, zstd")).toBe("br");
  expect(pickEncoding("gzip, deflate")).toBe("gzip");
  expect(pickEncoding("br;q=0, gzip;q=0.5")).toBe("gzip");
  expect(pickEncoding("*")).toBe("gzip");
  expect(pickEncoding("identity")).toBe("identity");
  expect(pickEncoding(null)).toBe("identity");
  expect(pickEncoding("gzip;q=0")).toBe("identity");
});
