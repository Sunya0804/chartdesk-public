// 판매판 빌드 설정: 내 앱 설정(package.json build)에서 개인 기능 폴더를 빼고 이름·출력 폴더·업데이트를 따로 둔다.
// 이름과 앱 ID, 업데이트 저장소는 판매 준비 단계에서 정한다(지금은 임시).
const { build } = require("./package.json");

const PERSONAL = ["personal/**", "public/personal/**"];

module.exports = {
  ...build,
  appId: "com.sunya0804.chartdesk.market",
  productName: "ChartDesk Market",
  // 설치 파일 안 package.json의 이름도 바꾼다. Electron은 이 이름으로 설정 폴더(%APPDATA%\\이름)를 정해서, 그대로 두면 내 앱과 키 파일을 같이 쓴다.
  extraMetadata: { productName: "ChartDesk Market", name: "chartdesk-market" },
  files: [...build.files.filter((file) => !PERSONAL.includes(file)), ...PERSONAL.map((file) => `!${file}`)],
  directories: { output: "dist-market" },
  nsis: { ...build.nsis, artifactName: "ChartDesk-Market-Setup-${version}.${ext}", shortcutName: "ChartDesk Market" },
  publish: null,
};
