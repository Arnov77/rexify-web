export interface AutoReplyRule {
  id: string;
  trigger: string;
  response: string;
  match: 'exact' | 'contains' | 'startswith' | 'regex';
  enabled: boolean;
}

// Konfigurasi auto-AI: dikirim ke POST /api/ai/heru-ai/ tiap balasan.
// system_prompt (kalau diisi) menimpa seluruh field lain di sisi API.
export interface AiSettings {
  name: string;
  persona: string;
  tone: string;
  defense_rules: string;
  custom_instructions: string;
  system_prompt: string;
}

export interface PluginsEnabled {
  autoReply: boolean;
  welcomeMsg: boolean;
  aiChat: boolean;
  downloader: boolean;
  antiLink: boolean;
}

// Satu baris tab Command: satu file plugin core (bisa berisi beberapa alias command).
// Katalog di-generate dari core lewat `npm run catalog` (core/scripts/list-commands.mjs).
export interface CommandEntry {
  file: string;
  category: string;
  commands: string[];
  tags: string[];
  help: string[];
  // Command owner/rowner tidak boleh dimatikan dari dashboard.
  locked: boolean;
  defaultDisabled: boolean;
}

export interface CommandCatalog {
  generatedAt: string;
  source: string;
  total: number;
  commands: CommandEntry[];
}

// Template teks grup. Kunci harus sama dengan GROUP_TEXT_SLOTS di core/lib/customization.js.
// String kosong = pakai default yang ditulis core/main.js.
export interface GroupTexts {
  welcome: string;
  bye: string;
  promote: string;
  demote: string;
  desc: string;
  subject: string;
  icon: string;
  revoke: string;
  announce_on: string;
  announce_off: string;
  restrict_on: string;
  restrict_off: string;
}

// Gaya satu kategori menu. Field kosong = pakai TAG_META bawaan core/plugins/info/menu.js.
export interface MenuTagStyle {
  icon?: string;
  label?: string;
  order?: number;
  hidden?: boolean;
}

export interface MenuCustomization {
  header: string;
  footer: string;
  tags: Record<string, MenuTagStyle>;
}

// Tampilan yang bisa diubah user. Disimpan DI DALAM custom_settings (JSONB), bukan kolom
// baru, lalu ditulis ke config.json sebagai key `customization`.
export interface Customization {
  group_texts: GroupTexts;
  menu: MenuCustomization;
}

export interface CustomSettings {
  // Identitas bot
  botname: string;
  ownername: string;
  // Kosong = pakai nomor session. Diisi kalau bot dikontrol dari nomor lain.
  owner_number: string;
  thumbnailUrl: string;
  audioUrl: string;
  web: string;

  // Grup & channel
  link_group: string;
  link_saluran: string;
  id_saluran: string;
  id_group: string;
  id_ownerGroup: string;

  // Limit
  limit_free: number;
  limit_premium: number;

  // Antilink
  antilink_whitelist_domain: string[];
  antilink_whitelist_number: string[];

  // Premium packages
  premium_packages: PremiumPackage[];

  // Sewa bot (fitur per grup, diaktifkan manual)
  sewa_enabled: boolean;
  sewa_packages: SewaPackage[];
  sewa_info: string;

  // Behaviour
  prefix: string;
  tz: string;
  typingDelay: number;
  readReceipt: boolean;

  // Auto suite: baca chat, lihat status, like status
  autoread: boolean;
  autostatus_view: boolean;
  autostatus_like: boolean;

  // Batasan chat: hanya grup / mode self (hanya owner)
  onlygrup: boolean;
  self: boolean;

  // API keys (opsional, diisi user sendiri; kalau kosong platform inject dari env)
  token_rex: string;
  token_jerexd: string;
  git_name: string;
  git_token: string;
  // Kunci API orkestrator render (render.rexapi.my.id). SENGAJA tidak
  // ditampilkan di dashboard: sudah di-inject otomatis dari AM_API_KEY di .env
  // platform. Field ini hanya untuk menimpa per bot bila suatu saat perlu.
  am_api_key: string;

  // Template grup & tampilan menu (lihat Customization di atas)
  customization: Customization;
}

export interface BotConfig {
  sessionId: string;
  autoReply: AutoReplyRule[];
  pluginsEnabled: PluginsEnabled;
  commandsDisabled: string[];
  customSettings: CustomSettings;
  aiSettings: AiSettings;
  updatedAt: Date;
}

export interface BotConfigRow {
  id: string;
  session_id: string;
  auto_reply: AutoReplyRule[] | null;
  plugins_enabled: Partial<PluginsEnabled> | null;
  commands_disabled: string[] | null;
  custom_settings: Partial<CustomSettings> | null;
  ai_settings: Partial<AiSettings> | null;
  updated_at: Date;
}

export type MatchType = AutoReplyRule['match'];

export interface PremiumPackage {
  id: string;
  label: string;
  days: number;
  price: number;
  permanent?: boolean;
}

// Paket sewa bot: durasi dalam hari, tanpa opsi permanen (core memaksa batas 3650 hari).
export interface SewaPackage {
  id: string;
  label: string;
  days: number;
  price: number;
}

// Bentuk config.json yang dibaca instance rex-bot-v2: semua key yang dipakai core wajib ada.
// Blok midtrans & proxy sengaja tidak ditulis, core memakai default-nya sendiri.
export interface BotConfigFile {
  botname: string;
  ownername: string;
  owner: string[];
  nomor: string;
  tz: string;
  thumbnailUrl: string;
  audioUrl: string;
  web: string;
  link: { group: string; saluran: string };
  id: { saluran: string; group: string; ownerGroup: string };
  limit: { free: number; premium: number };
  antilink: { whitelist_domain: string[]; whitelist_number: string[] };
  premium: { packages: PremiumPackage[] };
  // Fitur sewa bot per grup. Default mati dan tanpa paket.
  sewa: { enabled: boolean; packages: SewaPackage[]; info: string };
  git: { name: string[]; token: string[] };
  // Kunci API orkestrator render; dibaca core sebagai global.amApiKey.
  amApiKey: string;
  apikey: { rex: string; jerexd: string };
  token: { rex: string; jerexd: string };
  auto_reply: AutoReplyRule[];
  autoread: boolean;
  autostatus_view: boolean;
  autostatus_like: boolean;
  onlygrup: boolean;
  self: boolean;
  commands_disabled: string[];
  // Dibaca core sebagai global.ai (lihat core/lib/global.js dan plugins/ai/auto-ai.js).
  ai: AiSettings;
  // Dibaca core lewat lib/customization.js (template grup + header/footer/tag menu).
  customization: Customization;
}