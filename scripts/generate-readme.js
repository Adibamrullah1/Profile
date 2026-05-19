const { GoogleGenerativeAI } = require("@google/generative-ai");
const fs = require("fs");
const path = require("path");

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" }); // Gratis & cepat

// ─── 1. Ambil data repo via GitHub API ────────────────────────────────────────
async function fetchRepoData() {
  const [owner, repo] = process.env.REPO_FULL_NAME.split("/");
  const headers = {
    Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const base = `https://api.github.com/repos/${owner}/${repo}`;

  const [repoRes, langsRes, releasesRes, contributorsRes] = await Promise.all([
    fetch(base, { headers }),
    fetch(`${base}/languages`, { headers }),
    fetch(`${base}/releases?per_page=1`, { headers }),
    fetch(`${base}/contributors?per_page=10`, { headers }),
  ]);

  const [repoData, languages, releases, contributors] = await Promise.all([
    repoRes.json(),
    langsRes.json(),
    releasesRes.json(),
    contributorsRes.json(),
  ]);

  const fileContext = readRepoFiles();

  return {
    name: repoData.name,
    full_name: repoData.full_name,
    owner,
    description: repoData.description || "",
    homepage: repoData.homepage || "",
    topics: repoData.topics || [],
    stars: repoData.stargazers_count,
    forks: repoData.forks_count,
    open_issues: repoData.open_issues_count,
    license: repoData.license?.spdx_id || "MIT",
    default_branch: repoData.default_branch || "main",
    languages: Object.keys(languages),
    latest_release: releases[0]?.tag_name || null,
    contributors: Array.isArray(contributors)
      ? contributors.map((c) => c.login)
      : [],
    file_context: fileContext,
  };
}

// ─── 2. Baca file penting di repo ─────────────────────────────────────────────
function readRepoFiles() {
  const context = {};
  const targets = [
    "package.json",
    "requirements.txt",
    "pyproject.toml",
    "Cargo.toml",
    "go.mod",
    "composer.json",
    "Dockerfile",
    "docker-compose.yml",
    ".env.example",
  ];

  for (const file of targets) {
    const filePath = path.join(process.cwd(), file);
    if (fs.existsSync(filePath)) {
      try {
        context[file] = fs.readFileSync(filePath, "utf-8").substring(0, 2000);
      } catch {}
    }
  }

  // Struktur direktori level 1
  try {
    const entries = fs.readdirSync(process.cwd(), { withFileTypes: true });
    context["_struktur"] = entries
      .filter((e) => !e.name.startsWith(".") && e.name !== "node_modules")
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .join("\n");
  } catch {}

  return context;
}

// ─── 3. Build prompt ──────────────────────────────────────────────────────────
function buildPrompt(data) {
  const filesInfo = Object.entries(data.file_context)
    .map(([name, content]) => `### ${name}\n\`\`\`\n${content}\n\`\`\``)
    .join("\n\n");

  return `Kamu adalah expert technical writer. Buatkan README.md yang profesional, lengkap, dan menarik untuk repo GitHub berikut.

## DATA REPO
- Nama: ${data.name}
- Full name: ${data.full_name}
- Owner: ${data.owner}
- Deskripsi: ${data.description || "(simpulkan dari file di repo)"}
- Homepage/Demo: ${data.homepage || "tidak ada"}
- Topics: ${data.topics.join(", ") || "tidak ada"}
- Bahasa: ${data.languages.join(", ") || "tidak terdeteksi"}
- License: ${data.license}
- Stars: ${data.stars} | Forks: ${data.forks} | Issues: ${data.open_issues}
- Latest release: ${data.latest_release || "belum ada"}
- Contributors: ${data.contributors.join(", ") || "tidak terdeteksi"}
- Default branch: ${data.default_branch}

## ISI FILE REPO
${filesInfo || "Tidak ada file konteks."}

## INSTRUKSI

Buat README.md dengan struktur berikut:

1. **Header tengah** — nama proyek besar, tagline singkat (gunakan \`<h1 align="center">\`)
2. **Badges** — gunakan shields.io:
   - \`https://img.shields.io/github/license/${data.full_name}\`
   - \`https://img.shields.io/github/stars/${data.full_name}?style=social\`
   - \`https://img.shields.io/github/forks/${data.full_name}?style=social\`
   - \`https://img.shields.io/github/last-commit/${data.full_name}\`
   - \`https://img.shields.io/github/issues/${data.full_name}\`
   ${data.latest_release ? `- \`https://img.shields.io/github/v/release/${data.full_name}\`` : ""}
3. **Demo link** (jika ada homepage, tampilkan tombol demo)
4. **Tentang Proyek** — deskripsi lebih lengkap
5. **Fitur Utama** — bullet points berisi fitur dengan emoji
6. **Tech Stack** — badge teknologi dari shields.io berdasarkan bahasa yang terdeteksi
   Format: \`![NamaTech](https://img.shields.io/badge/NamaTech-WARNA?style=for-the-badge&logo=namatech&logoColor=white)\`
7. **Memulai (Getting Started)**:
   - Prerequisites
   - Instalasi (sesuaikan perintah dengan tech stack yang terdeteksi)
8. **Cara Penggunaan** — contoh command / screenshot placeholder
9. **Struktur Proyek** — tree direktori singkat dalam code block
10. **Kontribusi** — langkah fork, branch, PR
11. **License** — sebutkan lisensi
12. **Kontak** — link GitHub profile

ATURAN:
- Tulis dalam Bahasa Indonesia kecuali nama teknis dan command
- Tambahkan emoji relevan di setiap heading
- Buat contoh instalasi yang akurat berdasarkan tech stack yang terdeteksi
- Tambahkan placeholder screenshot: \`![Screenshot](screenshots/app.png)\`
- Output HANYA konten Markdown, tanpa penjelasan di luar Markdown`;
}

// ─── 4. Generate via Gemini ───────────────────────────────────────────────────
async function generateReadme(data) {
  console.log("🤖 Mengirim data ke Gemini API...");
  const result = await model.generateContent(buildPrompt(data));
  let text = result.response.text();
  // Bersihkan jika ada wrapper markdown dari Gemini
  text = text.replace(/^```markdown\n?/i, "").replace(/\n?```$/i, "").trim();
  return text;
}

// ─── 5. Main ─────────────────────────────────────────────────────────────────
async function main() {
  try {
    console.log("📡 Mengambil data repo dari GitHub API...");
    const repoData = await fetchRepoData();
    console.log(`✅ Repo: ${repoData.full_name}`);
    console.log(`   Bahasa: ${repoData.languages.join(", ")}`);
    console.log(`   Topics: ${repoData.topics.join(", ")}`);

    const readme = await generateReadme(repoData);
    console.log("✅ README berhasil digenerate!");

    fs.writeFileSync(path.join(process.cwd(), "README.md"), readme, "utf-8");
    console.log("✅ README.md berhasil ditulis!");
  } catch (err) {
    console.error("❌ Error:", err.message);
    process.exit(1);
  }
}

main();
