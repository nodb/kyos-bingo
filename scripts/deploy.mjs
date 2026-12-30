// Vercel 배포: npm run deploy
// - .env 의 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 를 Vercel 빌드에 넘긴다 (GitHub 없이 이 PC에서 바로 배포)
// - 처음 한 번은 Vercel 프로젝트(kyos-bingo)를 만들고 이 폴더와 연결한다
// 준비: npx vercel login
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const PROJECT = 'kyos-bingo';
const KEYS = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];

const env = {};
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const missing = KEYS.filter((k) => !env[k]);
if (missing.length) {
  console.error(`.env 에 ${missing.join(', ')} 값이 없어요. .env.example 을 참고해 주세요.`);
  process.exit(1);
}

const vercel = (args, { allowFail = false } = {}) => {
  console.log(`\n> vercel ${args.join(' ')}`);
  // 회사망 SSL 검사 인증서를 Node 가 믿도록 Windows 인증서 저장소 사용 (없으면 'fetch failed')
  const nodeOptions = [process.env.NODE_OPTIONS, '--use-system-ca'].filter(Boolean).join(' ');
  const r = spawnSync('npx', ['--yes', 'vercel', ...args], {
    stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, NODE_OPTIONS: nodeOptions },
  });
  if (r.status !== 0 && !allowFail) process.exit(r.status ?? 1);
  return r.status === 0;
};

if (!fs.existsSync('.vercel/project.json')) {
  vercel(['project', 'add', PROJECT], { allowFail: true }); // 이미 있으면 실패해도 괜찮음
  vercel(['link', '--yes', '--project', PROJECT]);
}

// --build-env: 화면 빌드용, --env: 서버 함수(api/keepalive.js) 실행용
const buildEnv = KEYS.flatMap((k) => ['--build-env', `${k}=${env[k]}`, '--env', `${k}=${env[k]}`]);
vercel(['deploy', '--prod', '--yes', ...buildEnv]);
console.log('\n배포 완료! 위의 Production 주소(https://….vercel.app)로 접속해 보세요.');
