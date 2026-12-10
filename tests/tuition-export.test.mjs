import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import {
  createLessonSocialExportSheets,
  createLessonSocialWorkbook,
  createTuitionExportSheets,
  createTuitionWorkbook,
  getCategoryFeeAmounts,
  getTuitionPaymentAmount,
  legacyTuitionStudentKey,
  sortRecordsByClass,
} from "../src/tuition-export.mjs";

const require = createRequire(import.meta.url);
const { createExamNumber, getStudentExamNumberDocumentId } = require("../lib/server/examNumbers.js");
const { studentRoster } = require("../lib/server/studentRoster.js");

const classKeyForRecord = (value) => String(value ?? "")
  .toLowerCase()
  .replace(/[^a-z0-9]/g, "")
  .replace(/^nursery(?=\d)/, "nur")
  .replace(/^sss/, "ss");

test("outstanding payments count lesson and social fees but not tuition", () => {
  const amounts = getCategoryFeeAmounts({
    paymentType: "OUTSTANDING",
    itemsSummary: "Tuition fee, 2 x Lesson fee, Social fee",
  }, "jss1", {
    tuition: { jss1: 36300 },
    lesson: { jss1: 5000 },
  });

  assert.deepEqual([...amounts], [
    ["lesson", 10000],
    ["social", 8000],
  ]);
});

test("lesson and social paid exports group students by fee category and skip outstanding records", () => {
  const sheets = createLessonSocialExportSheets([
    {
      studentName: "Chika Cole",
      class: "JSS 1",
      paymentType: "CARD",
      itemsSummary: "Lesson fee",
      timestamp: "2026-11-18T10:00:00.000Z",
    },
    {
      studentName: "Bola Bello",
      class: "Basic 1",
      paymentType: "CARD",
      itemsSummary: "Lesson fee",
      timestamp: "2026-11-19T10:00:00.000Z",
    },
    {
      studentName: "Ada Okafor",
      class: "Basic 1",
      parentEmail: "parent@example.com",
      paymentType: "CARD",
      itemsSummary: "Lesson fee, Social fee",
      timestamp: "2026-11-20T10:00:00.000Z",
    },
    {
      studentName: "Ada Okafor",
      class: "Basic 1",
      parentEmail: "parent@example.com",
      paymentType: "CARD",
      itemsSummary: "Social fee",
      timestamp: "2026-11-21T10:00:00.000Z",
    },
    {
      studentName: "Bola Bello",
      class: "JSS 1",
      paymentType: "OUTSTANDING",
      itemsSummary: "Lesson fee",
    },
  ], classKeyForRecord, new Map([
    ["ada okafor|basic1", "000201"],
  ]));

  assert.deepEqual(
    sheets.lesson.map(({ "Student name": name, Class: className }) => [name, className]),
    [
      ["Ada Okafor", "Basic 1"],
      ["Bola Bello", "Basic 1"],
      ["Chika Cole", "JSS 1"],
    ],
  );
  assert.equal(sheets.lesson[0]["Student name"], "Ada Okafor");
  assert.equal(sheets.lesson[0]["Payment records"], 1);
  assert.equal(sheets.lesson[0]["Exam number"], "000201");
  assert.equal(sheets.social.length, 1);
  assert.equal(sheets.social[0]["Payment records"], 2);
  assert.equal(sheets.social[0]["Latest payment"], "2026-11-21T10:00:00.000Z");
  assert.equal(sheets.social[0]["Items summary"], "Lesson fee, Social fee; Social fee");
});

test("class sorting follows the session schedule and puts unknown classes last", () => {
  const records = [
    { class: "SSS 2" },
    { class: "Basic 3-4" },
    { class: "Nursery 1" },
    { class: "Reception" },
    { class: "KG 2" },
    { class: "Basic 1" },
    { class: "JSS 1" },
    { class: "Unknown" },
  ];

  assert.deepEqual(
    sortRecordsByClass(records, classKeyForRecord).map(({ class: className }) => className),
    ["Reception", "KG 2", "Nursery 1", "Basic 1", "Basic 3-4", "JSS 1", "SSS 2", "Unknown"],
  );
});

test("tuition payments use the item summary and transaction total, including outstanding records", () => {
  assert.equal(getTuitionPaymentAmount({
    paymentType: "OUTSTANDING",
    itemsSummary: "Tuition fee",
    total: 20000,
  }, 30100), 20000);
  assert.equal(getTuitionPaymentAmount({
    paymentType: "OUTSTANDING",
    itemsSummary: "Tuition fee",
    total: 50300,
  }, 30100), 30100);
  assert.equal(getTuitionPaymentAmount({
    itemsSummary: "Exercise books",
    total: 50300,
  }, 30100), 0);
  assert.equal(getTuitionPaymentAmount({
    itemsSummary: "Tuition fee",
    total: "NGN 20,000",
  }, 30100), 20000);
});

test("legacy exam ID lookup preserves the previous parent-email student key", () => {
  assert.equal(legacyTuitionStudentKey({
    studentName: "Ada  Okafor",
    class: "JSS 1",
    parentEmail: " Parent@Example.com ",
  }, classKeyForRecord), "ada okafor|jss1|parent@example.com");
});

test("exam numbers use the 000 prefix and a unique three-digit format", () => {
  const first = createExamNumber();
  const second = createExamNumber();
  const studentKey = "ada okafor|basic1|parent@example.com";
  const documentId = getStudentExamNumberDocumentId(studentKey);

  assert.match(first, /^000\d{3}$/);
  assert.match(second, /^000\d{3}$/);
  assert.notEqual(first.slice(3), "000");
  assert.notEqual(second.slice(3), "000");
  assert.equal(getStudentExamNumberDocumentId(studentKey), documentId);
  assert.notEqual(getStudentExamNumberDocumentId(`${studentKey}|different`), documentId);
  assert.match(documentId, /^[a-f0-9]{64}$/);
});

test("export sheets group visible student records and separate complete from incomplete tuition", () => {
  const records = [
    { studentName: "Ada Okafor", class: "Basic 1", parentEmail: "parent@example.com" },
    { studentName: "Ada  Okafor", class: "Basic 1", parentEmail: "PARENT@example.com" },
    { studentName: "Bola Bello", class: "JSS 1", parentEmail: "other@example.com" },
    { studentName: "Chika Cole", class: "Unknown", parentEmail: "third@example.com" },
  ];
  const statuses = new Map([
    ["ada okafor|basic1", { state: "complete", paid: 34450, rate: 34450 }],
    ["bola bello|jss1", { state: "partial", paid: 10000, rate: 36300 }],
    ["chika cole|unknown", { state: "unavailable", paid: 0 }],
  ]);
  const sheets = createTuitionExportSheets(records, statuses, classKeyForRecord, new Map([
    ["ada okafor|basic1", "000201"],
  ]));

  assert.equal(sheets.paid.length, 1);
  assert.equal(sheets.paid[0]["Student name"], "Ada Okafor");
  assert.equal(sheets.paid[0]["Exam number"], "000201");
  assert.equal(sheets.notPaid.length, 2);
  assert.equal(sheets.notPaid[0]["Exam number"], "");
  assert.equal(sheets.notPaid[0].Status, "Partially paid");
  assert.equal(sheets.notPaid[0]["Balance (NGN)"], 26300);
  assert.equal(sheets.notPaid[1].Status, "Needs review");
  assert.equal(sheets.notPaid[1]["Balance (NGN)"], null);
});

test("roster export retains previous payment students and includes their saved exam numbers", () => {
  assert.equal(studentRoster.length, 158);
  assert.deepEqual(
    studentRoster.filter(({ name }) => [
      "enendu favour",
      "obi oscar",
      "ejifor praise",
      "madu desmond",
      "ejike chimobi",
    ].includes(name.toLocaleLowerCase())).map(({ name, className }) => [name.toLocaleLowerCase(), className]),
    [
      ["ejike chimobi", "JSS2"],
      ["enendu favour", "SS2"],
      ["obi oscar", "SS2"],
      ["ejifor praise", "SS2"],
      ["madu desmond", "SS2"],
    ],
  );
  const examNumbers = new Map(studentRoster.map((student, index) => [
    `${student.name.toLocaleLowerCase()}|${student.className.toLocaleLowerCase().replace(/[^a-z0-9]/g, "")}`,
    `000${String(index + 1).padStart(3, "0")}`,
  ]));
  examNumbers.set("previous student|jss1", "000999");
  const records = [
    { studentName: "Amanie Joseph", class: "JSS 1", parentEmail: "amanie@example.com" },
    { studentName: "Previous Student", class: "JSS 1", parentEmail: "previous@example.com" },
  ];
  const statuses = new Map([
    ["amanie joseph|jss1", { state: "complete", paid: 36300, rate: 36300 }],
    ["previous student|jss1", { state: "complete", paid: 36300, rate: 36300 }],
  ]);
  const sheets = createTuitionExportSheets(records, statuses, classKeyForRecord, examNumbers, studentRoster);

  assert.equal(sheets.paid.length, 2);
  assert.equal(sheets.paid[0]["Student name"], "Amanie Joseph");
  assert.equal(sheets.paid[0]["Parent email"], "amanie@example.com");
  assert.equal(sheets.paid[0]["Exam number"], "000001");
  assert.equal(sheets.paid[1]["Student name"], "Previous Student");
  assert.equal(sheets.paid[1]["Exam number"], "000999");
  assert.equal(sheets.notPaid.length, 157);
  assert.equal(sheets.notPaid[0]["Student name"], "Elochukwu David");
  assert.equal(sheets.notPaid[0]["Exam number"], "000002");
});

test("workbook contains the two named worksheets and exported rows", async () => {
  const buffer = createTuitionWorkbook({
    paid: [{ "Student name": "Ada Okafor", Class: "Basic 1", "Parent email": "parent@example.com", Status: "Paid in full", "Tuition due (NGN)": 34450, "Tuition paid (NGN)": 34450, "Balance (NGN)": 0, "Exam number": "000201" }],
    notPaid: [{ "Student name": "Bola Bello", Class: "JSS 1", "Parent email": "other@example.com", Status: "Partially paid", "Tuition due (NGN)": 36300, "Tuition paid (NGN)": 10000, "Balance (NGN)": 26300 }],
  });
  const files = unzipSync(buffer);
  const workbook = strFromU8(files["xl/workbook.xml"]);
  const paidSheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  const notPaidSheet = strFromU8(files["xl/worksheets/sheet2.xml"]);

  assert.match(workbook, /name="Paid in full"/);
  assert.match(workbook, /name="Not paid in full"/);
  assert.match(paidSheet, /<autoFilter ref="A1:H2"\/>/);
  assert.match(paidSheet, /<t xml:space="preserve">Exam number<\/t>/);
  assert.match(paidSheet, /<c r="H2" t="inlineStr"><is><t xml:space="preserve">000201<\/t><\/is><\/c>/);
  assert.match(paidSheet, /<t xml:space="preserve">Ada Okafor<\/t>/);
  assert.match(paidSheet, /<v>34450<\/v>/);
  assert.match(notPaidSheet, /<t xml:space="preserve">Student name<\/t>/);
  assert.match(notPaidSheet, /<c r="G2" s="3"><f>MAX\(E2-F2,0\)<\/f><v>26300<\/v><\/c>/);
});

test("lesson and social workbook separates category-specific paid student sheets", () => {
  const buffer = createLessonSocialWorkbook({
    lesson: [{
      "Student name": "Ada Okafor",
      Class: "Basic 1",
      "Parent email": "parent@example.com",
      "Payment records": 1,
      "Items summary": "Lesson fee",
      "Latest payment": "2026-11-20",
      "Exam number": "000201",
    }],
    social: [],
  });
  const files = unzipSync(buffer);
  const workbook = strFromU8(files["xl/workbook.xml"]);
  const lessonSheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  const socialSheet = strFromU8(files["xl/worksheets/sheet2.xml"]);

  assert.match(workbook, /name="Lesson paid"/);
  assert.match(workbook, /name="Social paid"/);
  assert.match(lessonSheet, /<t xml:space="preserve">Payment records<\/t>/);
  assert.match(lessonSheet, /<t xml:space="preserve">000201<\/t>/);
  assert.match(socialSheet, /<autoFilter ref="A1:G1"\/>/);
});
