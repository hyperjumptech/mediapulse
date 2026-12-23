/** @vitest-environment node */
import { describe, expect, it } from "vitest";

import { claimsAvailableLabourAsStaff } from "./labour-pool-claim.js";

const POOL_SOURCE =
  "Kawasan Industri Contoh didukung ketersediaan lebih dari 650.000 tenaga kerja terampil dan semi-terampil di wilayah sekitarnya. Kawasan itu dibuka pada Juni.";

describe("claimsAvailableLabourAsStaff", () => {
  it.each([
    "The park employs over 650,000 workers",
    "The park employs over 650,000",
    "The park has a workforce of over 650,000",
    "The park boasts 650,000 skilled workers",
    "Over 650 thousand workers are employed at the park",
    "Kawasan itu mempekerjakan lebih dari 650.000 pekerja",
  ])("flags an available labour pool reported as staff: %s", (point) => {
    expect(claimsAvailableLabourAsStaff(point, POOL_SOURCE)).toBe(true);
  });

  it.each([
    "Didukung potensi 650.000 tenaga kerja di sekitar kawasan.",
    "Around 650,000 skilled and semi-skilled workers are available nearby.",
    "Ketersediaan 650.000 tenaga kerja. Kawasan seluas 650.000 meter persegi.",
  ])("recognises a labour pool in the source: %s", (source) => {
    expect(
      claimsAvailableLabourAsStaff("The park employs 650,000 workers", source),
    ).toBe(true);
  });

  it.each([
    "More than 650,000 skilled workers are available around the park",
    "The park has 650,000 workers available in the surrounding region",
    "The park has access to 650,000 skilled workers",
    "The park has a labour pool of 650,000 workers",
    "The park employs 900,000 workers",
    "The park opened in June",
  ])("accepts a point that does not claim the pool as staff: %s", (point) => {
    expect(claimsAvailableLabourAsStaff(point, POOL_SOURCE)).toBe(false);
  });

  it.each([
    [
      "The company employs 12,500 workers",
      "The company, which has 12,500 employees, said the report is available on its website.",
    ],
    [
      "The bank has 12,500 employees",
      "The bank employs 12,500 people and made Rp5 trillion available for loans.",
    ],
    [
      "The bank has 12,500 employees",
      "The bank made housing loans available for 12,500 employees.",
    ],
    [
      "The company employs 12,500 workers",
      "Perusahaan mempekerjakan 12.500 karyawan dan menyediakan mess yang tersedia di lokasi.",
    ],
    [
      "The plant employs 12,500 people",
      "Tersedia 12.500 tenaga kerja. Pabrik itu mempekerjakan 12.500 karyawan.",
    ],
    [
      "The service has reached 1.5 million people",
      "The service is available to 1.5 million people.",
    ],
    [
      "The developer has 3,000 homes for workers",
      "Developer memiliki 3.000 rumah yang tersedia bagi pekerja.",
    ],
  ])("accepts %s when the source says: %s", (point, source) => {
    expect(claimsAvailableLabourAsStaff(point, source)).toBe(false);
  });
});
