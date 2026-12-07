export const DEPARTMENTS = [
  {
    id: "faculty",
    name: "Faculty Block",
    shortName: "Faculty",
    audience: "Teachers & staff",
    description: "Attendance, timetables, homework and the academic day — together in one calm workspace.",
    angle: -60,
    next: "/dashboard",
  },
  {
    id: "finance",
    name: "Finance Office",
    shortName: "Finance",
    audience: "Accounts & bursars",
    description: "Fee challans, collections, defaulters and reconciliation, with every rupee accounted for.",
    angle: -30,
    next: "/dashboard",
  },
  {
    id: "principal",
    name: "Principal's Office",
    shortName: "Principal",
    audience: "School leadership",
    description: "A complete view of your institution, from admissions and attendance to staff and finances.",
    angle: 0,
    next: "/dashboard",
  },
  {
    id: "admissions",
    name: "Admissions Office",
    shortName: "Admissions",
    audience: "Admissions & registrar",
    description: "Guide every inquiry through admission, section placement and the first fee voucher.",
    angle: 30,
    next: "/dashboard",
  },
  {
    id: "classroom",
    name: "Classroom",
    shortName: "Students",
    audience: "Students & parents",
    description: "Homework, attendance, results, notices and fee vouchers — available wherever you are.",
    angle: 60,
    next: "/portal",
  },
] as const;

export type Department = (typeof DEPARTMENTS)[number];
export type DepartmentId = Department["id"];

export function getDepartment(id: string | null): Department | undefined {
  return DEPARTMENTS.find((department) => department.id === id);
}
