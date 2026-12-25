// PM2 — backend (Bun + Elysia)
//   เริ่ม / ใช้ค่าใหม่ : pm2 startOrRestart ecosystem.config.cjs --update-env
//   ดู log           : pm2 logs exp-api
//
// ค่าเชื่อมต่อ รหัสลับ และ PORT อยู่ใน .env (Bun โหลดเองจาก cwd) — ห้ามใส่ในไฟล์นี้ เพราะไฟล์นี้อยู่ใน git
const { existsSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')

// ต้องชี้ไปที่ตัวโปรแกรม bun จริง: บน Windows ถ้าได้ bun.cmd (ติดตั้งผ่าน npm) PM2 จะสั่งรันไม่ได้
// ติดตั้งไว้ที่อื่น ให้ตั้ง environment variable BUN_PATH เป็นที่อยู่เต็มของ bun.exe
const exe = process.platform === 'win32' ? 'bun.exe' : 'bun'
const bun = [
  process.env.BUN_PATH,
  process.env.BUN_INSTALL && join(process.env.BUN_INSTALL, 'bin', exe),
  join(homedir(), '.bun', 'bin', exe),
  process.env.APPDATA && join(process.env.APPDATA, 'npm', 'node_modules', 'bun', 'bin', exe),
].find(p => p && existsSync(p)) ?? 'bun'

module.exports = {
  apps: [
    {
      name: 'exp-api',
      cwd: __dirname, // uploads/ logs/ และ .env อ้างจากโฟลเดอร์นี้
      script: bun,
      args: 'src/index.ts',
      interpreter: 'none',

      // ห้ามเพิ่มเป็นหลาย instance / cluster: งานตามเวลา (แจ้งเตือนใบลา เบิกเดินทาง ยกยอดวันลา)
      // เริ่มพร้อมเซิร์ฟเวอร์ทุกตัว ถ้ารันซ้อนกันอาจส่งหมอพร้อมซ้ำ และตัวจำกัดจำนวนครั้งนับแยกกัน
      exec_mode: 'fork',
      instances: 1,

      watch: false,
      autorestart: true,
      exp_backoff_restart_delay: 200, // ล้มซ้ำๆ จะเว้นช่วงนานขึ้นเอง (เช่น ฐานข้อมูลยังไม่พร้อมตอนเปิดเครื่อง)
      max_memory_restart: '1G',
      windowsHide: true,

      out_file: join(__dirname, 'logs', 'pm2-out.log'),
      error_file: join(__dirname, 'logs', 'pm2-error.log'),
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
    },
  ],
}
