import { Elysia } from "elysia";
import { openapi } from "@elysiajs/openapi";
import { authRoutes } from "./routes/authRoutes";
import { userRoutes } from "./routes/userRoutes";
import { systemRoutes } from "./routes/systemRoutes";
import { permissionRoutes, roleRoutes, userRoleRoutes } from "./routes/permissionRoutes";
import { hrRoutes } from "./routes/hrRoutes";
import { itRoutes } from "./routes/itRoutes";
import { equipmentRoutes, equipmentV2Routes } from "./routes/equipmentRoutes";
import { hisMySessionRoutes, hisRoutes } from "./routes/hisRoutes";
import { itRiskRoutes } from "./routes/itRiskRoutes";
import { itActivityRoutes } from "./routes/itActivityRoutes";
import { itIncidentReportRoutes } from "./routes/itIncidentReportRoutes";
import { itUserRequestRoutes } from "./routes/itUserRequestRoutes";
import { userRolesRoutes } from "./routes/userRolesRoutes";
import { accountingRoutes } from "./routes/accountingRoutes";
import { medicalStatRoutes } from "./routes/medicalStatRoutes";
import { itRoadmapRoutes, itRoadmapSwaggerTags } from "./routes/itRoadmapRoutes";
import { assetDonationRoutes } from "./routes/assetDonationRoutes";
import { contractGuaranteeRoutes } from "./routes/contractGuaranteeRoutes";
import { mfaAdminRoutes } from "./routes/mfaAdminRoutes";
import { userCredentialRoutes } from "./routes/userCredentialRoutes";
import { appModuleRoutes } from "./routes/appModuleRoutes";
import { pageViewRoutes } from "./routes/pageViewRoutes";
import { hrPostRoutes } from "./routes/hrPostRoutes";
import { hrdTravelRoutes } from "./routes/hrdTravelRoutes";
import { itAssetRoutes } from "./routes/itAssetRoutes";
import { itAssetRiskRoutes } from "./routes/itAssetRiskRoutes";
import { itBiaRoutes } from "./routes/itBiaRoutes";
import { itRiskRegisterRoutes } from "./routes/itRiskRegisterRoutes";
import { itExecutiveRoutes } from "./routes/itExecutiveRoutes";
import { itThirdPartyRoutes } from "./routes/itThirdPartyRoutes";
import { genHousingRoutes } from "./routes/genHousingRoutes";
import { itHaitRoutes } from "./routes/itHaitRoutes";
import { itSmartHospitalRoutes } from "./routes/itSmartHospitalRoutes";
import { itDevRequestRoutes } from "./routes/itDevRequestRoutes";
import { loggerMiddleware } from "./middlewares/loggerMiddleware";
import { startLeaveRolloverJob } from "./services/leaveRollover";
import { startLeaveNotifyJob } from "./services/leaveNotify";
import { startTravelClaimNotifyJob } from "./services/travelClaimNotify";

const app = new Elysia()
  .use(loggerMiddleware)
  .use(
    // เอกสาร API (เดิม @elysiajs/swagger ซึ่งดึง zod/nanoid เวอร์ชันมีช่องโหว่มาด้วย — openapi ไม่มี dependency)
    openapi({
      path: '/docs',
      documentation: {
        info: {
          title: "ERP API Documentation",
          version: "1.0.0",
          description: "API สำหรับระบบ ERP (Core Kon)",
        },
        tags: [
          { name: 'Auth', description: 'Authentication endpoints' },
          { name: 'Equipment', description: 'ค้นหาครุภัณฑ์จากฐานข้อมูล deprecia' },
          { name: 'HIS', description: 'HIS endpoints (online sessions)' },
          { name: 'HR', description: 'HR endpoints (leave types)' },
          { name: 'IT', description: 'IT endpoints (equipment types)' },
          { name: 'IT Activity', description: 'IT Activity Log — HAIT ข้อ 4.5 บันทึกกิจกรรมเจ้าหน้าที่ IT' },
          { name: 'IT Incident Report', description: 'IT Incident Report — รายงานและติดตามเหตุการณ์ด้าน IT' },
          { name: 'IT User Request', description: 'IT User Request — การขอรหัสผู้ใช้งานระบบ (ส่ง credential ผ่านหมอพร้อม)' },
          { name: 'IT Risk', description: 'IT Risk Management (TMI/ISO 27001)' },
          
          { name: 'System', description: 'System data endpoints (missions, majors, submajors)' },
          { name: 'Users', description: 'User management endpoints' },
          { name: 'Users - Permissions', description: 'Permission management endpoints' },
          { name: 'Users - Roles', description: 'Role management and role-permission mapping endpoints' },
          // แท็กของโมดูล IT Roadmap — นิยามไว้ในไฟล์ route (แก้ที่เดียว)
          ...itRoadmapSwaggerTags,
          { name: 'AssetDonation', description: 'ระบบรับบริจาคครุภัณฑ์โรงพยาบาล — เจ้าหน้าที่รับบริจาค → กรรมการ 3 ท่านลงมติ → ฝ่ายพัสดุขึ้นทะเบียน' },
          { name: 'MFA', description: 'ตั้งค่าการยืนยันตัวตนสองชั้น (OTP ผ่าน Line หมอพร้อม) — เฉพาะ ADMIN' },
          { name: 'UserCredential', description: 'จัดการ username / รหัสผ่าน / เลขบัตรประชาชนของบุคลากร — เฉพาะ ADMIN และ IT_STAFF' },
          { name: 'HrdTravel', description: 'เดินทางไปราชการ (งานพัฒนาทรัพยากรบุคคล HRD) — ตั้งค่าเบี้ยเลี้ยง เฉพาะ ADMIN และ HRD' },
          { name: 'GeneralHousing', description: 'ขอห้องพัก/บ้านพักเจ้าหน้าที่ (งานบริหารงานทั่วไป) — ผ่านสายบังคับบัญชา แล้วเจ้าหน้าที่ดูแลบ้านพักบันทึกผล' },
        ],
        components: {
          securitySchemes: {
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT'
            }
          }
        },
        security: [{ bearerAuth: [] }]
      },
    })
  )
  .use(authRoutes)
  .use(userRoutes)
  .use(systemRoutes)
  .use(permissionRoutes)
  .use(roleRoutes)
  .use(userRoleRoutes)
  .use(userRolesRoutes)
  .use(hrRoutes)
  .use(itRoutes)
  .use(equipmentRoutes)
  .use(equipmentV2Routes)
  .use(hisMySessionRoutes)
  .use(hisRoutes)
  .use(itRiskRoutes)
  .use(itActivityRoutes)
  .use(itIncidentReportRoutes)
  .use(itUserRequestRoutes)
  .use(accountingRoutes)
  .use(medicalStatRoutes)
  .use(itRoadmapRoutes)
  .use(assetDonationRoutes)
  .use(contractGuaranteeRoutes)
  .use(mfaAdminRoutes)
  .use(userCredentialRoutes)
  .use(appModuleRoutes)
  .use(pageViewRoutes)
  .use(hrPostRoutes)
  .use(hrdTravelRoutes)
  .use(itAssetRoutes)
  .use(itAssetRiskRoutes)
  .use(itBiaRoutes)
  .use(itRiskRegisterRoutes)
  .use(itExecutiveRoutes)
  .use(itThirdPartyRoutes)
  .use(genHousingRoutes)
  .use(itHaitRoutes)
  .use(itSmartHospitalRoutes)
  .use(itDevRequestRoutes)
  //.get("/", () => "Hello Elysia")
  .listen(process.env.PORT || 5000);

// ยกยอดวันลาพักผ่อนอัตโนมัติเมื่อข้ามปีงบประมาณ (ปิดอยู่ เปิดได้ด้วย LEAVE_AUTO_ROLLOVER_ENABLED=true)
startLeaveRolloverJob();
startLeaveNotifyJob();
startTravelClaimNotifyJob();

console.log(
  `🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`
);
