// ==UserScript==
// @name         HH.ru Auto-Apply Assistant (Multi-AI v6.1)
// @namespace    http://tampermonkey.net/
// @version      6.1
// @description  Умный автоотклик на hh.ru с поддержкой Gemini, Claude и Qwen.
// @author       HH Auto-Apply Builder
// @match        https://*.hh.ru/search/*
// @match        https://*.hh.ru/vacancy/*
// @match        https://*.hh.ru/applicant/*
// @match        https://hh.ru/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      generativelanguage.googleapis.com
// @connect      api.anthropic.com
// @connect      dashscope.aliyuncs.com
// @connect      dashscope-intl.aliyuncs.com
// @connect      api.hh.ru
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    const DEFAULT_RESUMES = [
        "Senior Project Manager / Delivery Manager (AI, ML, Highload, Digital Products)",
        "Senior Project Manager PMP (AI, Digital Transformation)",
        "Delivery manager, PMP - AI/ML, Computer Vision",
        "Senior IT Project Manager (PMP)"
    ];
    // Список по умолчанию из прошлых версий: если пользователь его не менял, заменяем на новый
    const OLD_DEFAULT_RESUMES = [
        "Senior Project Manager PMP (AI, Digital Transformation)",
        "Program Manager / Delivery Lead",
        "Senior IT Project Manager (PMP)",
        "Scrum Master / Agile Delivery Manager"
    ];

    let USER_PROFILE = GM_getValue('autoApplyUserProfile', `PMP сертифицированный руководитель проектов с 10+ летним опытом управления IT-программами в международных корпорациях:
- Alcoa (аэрокосмический сектор, ключевой поставщик Boeing)
- Nestle (портфель 30+ digital-проектов, бюджет 150+ млн руб)
- Северсталь Tech Lab (Industrial AI, успешный вывод CV-систем в production)
Опыт параллельного ведения масштабных программ, управление стейкхолдерами, повышение velocity команды на 20% после Scrum-трансформации. Свободный английский, паспорт ЕС, полная готовность к релокации.`);

    let RESUME_LIST = JSON.parse(GM_getValue('autoApplyResumeList', JSON.stringify(DEFAULT_RESUMES)));
    if (JSON.stringify(RESUME_LIST) === JSON.stringify(OLD_DEFAULT_RESUMES)) {
        RESUME_LIST = [...DEFAULT_RESUMES];
        GM_setValue('autoApplyResumeList', JSON.stringify(RESUME_LIST));
    }

    const AI_PROVIDERS = {
        gemini: {
            name: 'Google Gemini',
            icon: '💎',
            models: [
            { id: 'gemini-flash-latest', name: 'Gemini Flash Latest (быстрый, рекомендуется)' },
            { id: 'gemini-flash-lite-latest', name: 'Gemini Flash-Lite Latest (сверхбыстрый)' },
            { id: 'gemini-pro-latest', name: 'Gemini Pro Latest (качественный)' }
        ],
        defaultModel: 'gemini-flash-latest'
    },
    claude: {
        name: 'Anthropic Claude',
        icon: '🟠',
        models: [
            { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5 (быстрый, дешевый)' },
            { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5 (качественный)' },
            { id: 'claude-opus-5-5', name: 'Claude Opus 5.5 (максимум)' }
        ],
        defaultModel: 'claude-haiku-4-5'
    },
    qwen: {
        name: 'Alibaba Qwen',
        icon: '🔵',
        models: [
            { id: 'qwen-turbo', name: 'Qwen Turbo (быстрый)' },
            { id: 'qwen-plus', name: 'Qwen Plus (средний)' },
            { id: 'qwen-max', name: 'Qwen Max (качественный)' }
        ],
        defaultModel: 'qwen-plus'
    }
};

    const CONFIG = {
        // Дневной лимит откликов: меняется прямо на панели, по умолчанию 30
        applyLimit: GM_getValue('autoApplyDailyLimit', 30),
        delayMinMs: 3000,
        delayMaxMs: 7000,
        coverLetterMode: GM_getValue('autoApplyCoverLetterMode', "ai"),
        coverLetterTemplate: GM_getValue('autoApplyCoverLetterTemplate', "Здравствуйте!\n\nМеня очень заинтересовала ваша вакансия \"{vacancy_title}\" в компании \"{company_name}\".\n\nЯ — сертифицированный руководитель проектов (PMP) с более чем 10-летним опытом управления IT-программами в крупнейших международных корпорациях (Alcoa, Nestle, Северсталь Тех Лаб). Имею опыт внедрения Industrial AI, управления портфелем из 30+ проектов и повышения velocity команды на 20%.\n\nОбладаю паспортом ЕС, свободным английским и полностью готов к релокации.\n\nБуду рад обсудить подробности на собеседовании!\n\nС уважением,\nКандидат"),
        aiProvider: GM_getValue('autoApplyAiProvider', "gemini"),
        geminiApiKey: GM_getValue('autoApplyGeminiApiKey', ""),
        geminiModel: GM_getValue('autoApplyGeminiModel', AI_PROVIDERS.gemini.defaultModel),
        claudeApiKey: GM_getValue('autoApplyClaudeApiKey', ""),
        // Модели Claude 3.x выведены из эксплуатации и возвращают 404 — переключаем на актуальную
        claudeModel: (() => {
            const saved = GM_getValue('autoApplyClaudeModel', AI_PROVIDERS.claude.defaultModel);
            return AI_PROVIDERS.claude.models.some(m => m.id === saved) ? saved : AI_PROVIDERS.claude.defaultModel;
        })(),
        qwenApiKey: GM_getValue('autoApplyQwenApiKey', ""),
        qwenModel: GM_getValue('autoApplyQwenModel', AI_PROVIDERS.qwen.defaultModel),
        selectedResumeTitle: GM_getValue('autoApplySelectedResume', RESUME_LIST[0] || DEFAULT_RESUMES[0]),
        questionsAction: GM_getValue('autoApplyQuestionsAction', "notify"),
        // Ждать ответов пользователя бесконечно (по умолчанию) или пропускать вакансию через N минут
        questionsTimeoutOn: GM_getValue('autoApplyQuestionsTimeoutOn', false),
        questionsTimeoutMin: GM_getValue('autoApplyQuestionsTimeoutMin', 4),
        // Факты для анкет работодателей: зарплата, город, формат работы и т.п.
        questionsInfo: GM_getValue('autoApplyQuestionsInfo', ''),
        autoConfirmRegion: GM_getValue('autoApplyAutoConfirmRegion', true),
        aiTemperature: GM_getValue('autoApplyAiTemperature', 0.7),
        aiMaxTokens: GM_getValue('autoApplyAiMaxTokens', 1000)
    };

    let state = {
        active: GM_getValue('autoApplyActive', false),
        scanned: GM_getValue('autoApplyScanned', 0),
        applied: GM_getValue('autoApplyApplied', 0),
        skipped: GM_getValue('autoApplySkipped', 0),
        // Счетчик откликов за текущий день (для дневного лимита)
        todayApplied: GM_getValue('autoApplyTodayApplied', 0),
        todayDate: GM_getValue('autoApplyTodayDate', ''),
        logs: JSON.parse(GM_getValue('autoApplyLogs', '[]'))
    };

    function todayKey() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    // В новый день счетчик дневного лимита обнуляется автоматически
    function ensureToday() {
        const today = todayKey();
        if (state.todayDate !== today) {
            state.todayDate = today;
            state.todayApplied = 0;
            GM_setValue('autoApplyTodayDate', today);
            GM_setValue('autoApplyTodayApplied', 0);
        }
    }

    function isDailyLimitReached() {
        ensureToday();
        return state.todayApplied >= CONFIG.applyLimit;
    }

    function stopOnDailyLimit() {
        addLog('info', 'System', 'Engine', '-', `🎯 Дневной лимит достигнут (${state.todayApplied}/${CONFIG.applyLimit}). Остановка. Сбросить счетчик можно кнопкой «↺» на панели.`);
        state.active = false;
        saveState();
    }

    function resetDailyCounter() {
        state.todayDate = todayKey();
        state.todayApplied = 0;
        saveState();
        addLog('info', 'System', 'Engine', '-', '↺ Счетчик дневного лимита сброшен');
    }

    function saveState() {
        GM_setValue('autoApplyActive', state.active);
        GM_setValue('autoApplyScanned', state.scanned);
        GM_setValue('autoApplyApplied', state.applied);
        GM_setValue('autoApplySkipped', state.skipped);
        GM_setValue('autoApplyTodayApplied', state.todayApplied);
        GM_setValue('autoApplyTodayDate', state.todayDate);
        GM_setValue('autoApplyLogs', JSON.stringify(state.logs));
        updatePanelUI();
    }

    function addLog(status, title, company, salary, reason) {
        const logEntry = {
            id: 'log_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
            timestamp: new Date().toLocaleTimeString(),
            title: title || 'N/A',
            company: company || 'N/A',
            salary: salary || 'N/A',
            status: status,
            reason: reason || ''
        };
        state.logs.unshift(logEntry);
        if (state.logs.length > 200) state.logs.length = 200;
        saveState();
    }

    function saveResumeList() {
        GM_setValue('autoApplyResumeList', JSON.stringify(RESUME_LIST));
    }

    function addResume(title) {
        if (title && title.trim() && !RESUME_LIST.includes(title.trim())) {
            RESUME_LIST.push(title.trim());
            saveResumeList();
            return true;
        }
        return false;
    }

    function removeResume(index) {
        if (index >= 0 && index < RESUME_LIST.length) {
            const removed = RESUME_LIST.splice(index, 1)[0];
            saveResumeList();
            if (CONFIG.selectedResumeTitle === removed && RESUME_LIST.length > 0) {
                CONFIG.selectedResumeTitle = RESUME_LIST[0];
                GM_setValue('autoApplySelectedResume', CONFIG.selectedResumeTitle);
            }
            return true;
        }
        return false;
    }

    function updateResumeSelect() {
        const select = document.getElementById('hh-select-resume');
        if (!select) return;
        select.innerHTML = '';
        RESUME_LIST.forEach((resume) => {
            const option = document.createElement('option');
            option.value = resume;
            option.textContent = resume;
            if (resume === CONFIG.selectedResumeTitle) option.selected = true;
            select.appendChild(option);
        });
        // Раньше здесь сравнивалось значение еще пустого списка, и при каждой загрузке страницы
        // выбранное резюме сбрасывалось на первое в списке. Сбрасываем, только если резюме удалено.
        if (RESUME_LIST.length > 0 && !RESUME_LIST.includes(CONFIG.selectedResumeTitle)) {
            CONFIG.selectedResumeTitle = RESUME_LIST[0];
            GM_setValue('autoApplySelectedResume', CONFIG.selectedResumeTitle);
        }
    }

    function renderResumeListInSettings() {
        const container = document.getElementById('hh-resume-list-container');
        if (!container) return;
        container.innerHTML = '';
        if (RESUME_LIST.length === 0) {
            container.innerHTML = '<div style="color: #6b7280; font-size: 12px; text-align: center; padding: 10px;">Список пуст. Добавьте резюме выше.</div>';
            return;
        }
        RESUME_LIST.forEach((resume, index) => {
            const item = document.createElement('div');
            item.style.cssText = 'display: flex; align-items: center; justify-content: space-between; background: #374151; padding: 8px 12px; border-radius: 6px; margin-bottom: 6px; border: 1px solid #4b5563;';
            const text = document.createElement('span');
            text.textContent = resume;
            text.style.cssText = 'color: #f3f4f6; font-size: 12px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-right: 8px;';
            const deleteBtn = document.createElement('button');
            deleteBtn.textContent = '🗑️';
            deleteBtn.style.cssText = 'background: #dc2626; color: white; border: none; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 11px; font-weight: bold;';
            deleteBtn.onclick = () => {
                if (confirm(`Удалить резюме "${resume}"?`)) {
                    removeResume(index);
                    renderResumeListInSettings();
                    updateResumeSelect();
                    addLog('info', 'System', 'Resume', '-', `🗑️ Удалено резюме: ${resume}`);
                }
            };
            item.appendChild(text);
            item.appendChild(deleteBtn);
            container.appendChild(item);
        });
    }

    const SCRIPT_VERSION = '6.1';

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function fillTemplate(jobTitle, companyName) {
        return CONFIG.coverLetterTemplate
            .replace(/{vacancy_title}/g, jobTitle)
            .replace(/{company_name}/g, companyName);
    }

    // \b в JS-регулярках работает только для ASCII, поэтому кириллические слова
    // считаем без границ слова (раньше кириллица не находилась вовсе и любая
    // русская вакансия с парой английских терминов определялась как английская).
    function detectLanguage(text) {
        if (!text) return 'ru';
        const cleanText = text.replace(/<[^>]*>/g, ' ');
        const cyrillicWords = cleanText.match(/[а-яё]{2,}/gi) || [];
        const latinWords = cleanText.match(/[a-z]{2,}/gi) || [];
        const totalWords = cyrillicWords.length + latinWords.length;
        if (totalWords === 0) return 'ru';
        return (latinWords.length / totalWords) > 0.6 ? 'en' : 'ru';
    }

    function getVacancyId(url) {
        const match = String(url || '').match(/\/vacancy\/(\d+)/) || String(url || '').match(/vacancyId=(\d+)/);
        return match ? match[1] : null;
    }

    function htmlToText(html) {
        if (!html) return '';
        const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
        doc.querySelectorAll('li').forEach(li => li.insertBefore(doc.createTextNode('• '), li.firstChild));
        doc.querySelectorAll('br, p, li, div, h1, h2, h3, h4, ul, ol').forEach(el => el.appendChild(doc.createTextNode('\n')));
        return (doc.body.textContent || '').replace(/[ \t ]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    }

    // Достает описание вакансии и ключевые навыки из документа страницы вакансии.
    function extractDescriptionFromDoc(doc) {
        let description = '';
        const selectors = [
            '[data-qa="vacancy-description"]',
            '.vacancy-description',
            '[data-qa="vacancy-branded"]',
            '.vacancy-branded-user-content'
        ];
        for (const selector of selectors) {
            const el = doc.querySelector(selector);
            if (el && el.innerHTML.trim()) {
                description = htmlToText(el.innerHTML);
                if (description) break;
            }
        }

        // Запасной вариант: hh.ru кладет состояние страницы в JSON внутри <template id="HH-Lux-InitialState">
        if (!description) {
            const stateEl = doc.querySelector('#HH-Lux-InitialState, template[id*="InitialState"]');
            if (stateEl) {
                try {
                    const json = JSON.parse(stateEl.innerHTML || stateEl.textContent);
                    const view = json.vacancyView || {};
                    description = htmlToText(view.description || (view.branding && view.branding.description) || '');
                } catch (e) { /* формат мог поменяться */ }
            }
        }

        const skills = Array.from(doc.querySelectorAll('[data-qa="skills-element"], [data-qa="bloko-tag__text"]'))
            .map(el => el.textContent.trim()).filter(Boolean);
        const uniqueSkills = [...new Set(skills)];
        if (description && uniqueSkills.length) {
            description += `\n\nКлючевые навыки: ${uniqueSkills.join(', ')}`;
        }
        return description;
    }

    function fetchFromHhApi(vacancyId) {
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://api.hh.ru/vacancies/${vacancyId}`,
                headers: { 'Accept': 'application/json' },
                timeout: 15000,
                onload: (response) => {
                    if (response.status < 200 || response.status >= 300) {
                        addLog('info', 'System', 'Fetch', '-', `⚠️ api.hh.ru вернул ${response.status}`);
                        resolve('');
                        return;
                    }
                    try {
                        const data = JSON.parse(response.responseText);
                        let text = htmlToText(data.description || '');
                        const skills = (data.key_skills || []).map(s => s.name).filter(Boolean);
                        if (text && skills.length) text += `\n\nКлючевые навыки: ${skills.join(', ')}`;
                        resolve(text);
                    } catch (e) {
                        resolve('');
                    }
                },
                onerror: () => resolve(''),
                ontimeout: () => resolve('')
            });
        });
    }

    async function fetchVacancyDescription(url) {
        const vacancyId = getVacancyId(url);
        if (!url || !vacancyId) {
            addLog('info', 'System', 'Fetch', '-', `⚠️ Не удалось определить ID вакансии по ссылке: ${url || 'нет ссылки'}`);
            return '';
        }

        // 1. Мы уже на странице этой вакансии — читаем прямо из DOM.
        if (getVacancyId(location.href) === vacancyId) {
            const fromPage = extractDescriptionFromDoc(document);
            if (fromPage) {
                addLog('info', 'System', 'Fetch', '-', `✅ Описание взято со страницы: ${fromPage.length} симв.`);
                return fromPage;
            }
        }

        // 2. Загружаем HTML страницы вакансии с того же домена (ссылка из выдачи может вести на другой поддомен).
        const pageUrl = `${location.origin}/vacancy/${vacancyId}`;
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 15000);
            const response = await fetch(pageUrl, { signal: controller.signal, credentials: 'include' });
            clearTimeout(timeoutId);
            if (response.ok) {
                const html = await response.text();
                const doc = new DOMParser().parseFromString(html, 'text/html');
                const description = extractDescriptionFromDoc(doc);
                if (description) {
                    addLog('info', 'System', 'Fetch', '-', `✅ Описание загружено: ${description.length} симв.`);
                    return description;
                }
                addLog('info', 'System', 'Fetch', '-', '⚠️ На странице вакансии описание не найдено, пробую api.hh.ru');
            } else {
                addLog('info', 'System', 'Fetch', '-', `⚠️ HTTP ${response.status} при загрузке вакансии, пробую api.hh.ru`);
            }
        } catch (e) {
            addLog('info', 'System', 'Fetch', '-', `⚠️ Ошибка загрузки страницы (${e.message}), пробую api.hh.ru`);
        }

        // 3. Публичный API hh.ru.
        const fromApi = await fetchFromHhApi(vacancyId);
        if (fromApi) {
            addLog('info', 'System', 'Fetch', '-', `✅ Описание получено через api.hh.ru: ${fromApi.length} симв.`);
        } else {
            addLog('info', 'System', 'Fetch', '-', '❌ Описание вакансии получить не удалось');
        }
        return fromApi;
    }

    function buildPrompt(jobTitle, companyName, vacancyDescription) {
        const isEnglish = detectLanguage(vacancyDescription + ' ' + jobTitle) === 'en';

        if (isEnglish) {
            return {
                lang: 'en',
                system: 'You are an expert career coach. You write compelling, concise cover letters tailored to a specific vacancy, using only facts from the candidate profile.',
                user: `I am applying for the position "${jobTitle}" at "${companyName}".

<vacancy_description>
${vacancyDescription || 'No detailed description provided. Focus on the job title.'}
</vacancy_description>

<my_profile>
${USER_PROFILE}
</my_profile>

Write a cover letter in ENGLISH for THIS vacancy:
1. Identify the 2-3 most important requirements or tasks from the vacancy description and name them explicitly.
2. For each one, show matching experience from my profile with concrete facts and numbers.
3. Mention the company name and why this role is interesting to me.
4. Use only facts from my profile; do not invent experience, companies or numbers.
5. 3-4 short paragraphs, at most 200 words, professional but warm tone, no generic filler phrases.
6. Output only the letter text: no markdown, no quotes, no subject line, no placeholders like [Name].`
            };
        }
        return {
            lang: 'ru',
            system: 'Вы — эксперт по карьере. Вы пишете убедительные лаконичные сопроводительные письма под конкретную вакансию, используя только факты из профиля кандидата.',
            user: `Я откликаюсь на вакансию "${jobTitle}" в компании "${companyName}".

<описание_вакансии>
${vacancyDescription || 'Подробное описание не предоставлено. Ориентируйтесь на название вакансии.'}
</описание_вакансии>

<мой_профиль>
${USER_PROFILE}
</мой_профиль>

Напишите сопроводительное письмо на РУССКОМ языке именно под ЭТУ вакансию:
1. Выделите 2-3 самых важных требования или задачи из описания вакансии и явно их назовите.
2. Для каждого покажите соответствующий опыт из моего профиля с конкретными фактами и цифрами.
3. Упомяните название компании и чем мне интересна эта позиция.
4. Используйте только факты из профиля, не выдумывайте опыт, компании и цифры.
5. 3-4 коротких абзаца, не более 200 слов, профессиональный и доброжелательный тон, без шаблонных фраз.
6. Выведите только текст письма: без markdown, кавычек, темы письма и заглушек вида [Имя].`
        };
    }

    function cleanAiText(text) {
        return text.replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').replace(/\*\*/g, '').trim();
    }

    // Модели с «размышлениями» тратят часть лимита токенов на reasoning,
    // поэтому лимит запроса берем с запасом, а длину письма задаем в промпте.
    function requestTokenLimit() {
        return Math.max(CONFIG.aiMaxTokens, 800) + 3000;
    }

    async function generateAICoverLetter(jobTitle, companyName, vacancyDescription) {
        const prompt = buildPrompt(jobTitle, companyName, vacancyDescription);
        const provider = CONFIG.aiProvider;
        const providerInfo = AI_PROVIDERS[provider];

        addLog('info', jobTitle, companyName, '-', `🤖 ${providerInfo.icon} ${providerInfo.name} (${CONFIG[provider + 'Model']}), язык: ${prompt.lang}, описание: ${vacancyDescription ? vacancyDescription.length : 0} симв.`);

        try {
            const result = await callAI(prompt);

            if (result && result.length >= 50) {
                addLog('info', jobTitle, companyName, '-', `✅ Ответ ИИ: ${result.length} симв. «${result.substring(0, 120)}...»`);
                return result;
            }
            addLog('info', jobTitle, companyName, '-', '⚠️ Пустой или слишком короткий ответ от ИИ');
            return null;
        } catch (e) {
            console.error(`${provider} generation failed:`, e);
            addLog('info', 'System', 'AI', '-', `❌ Ошибка ИИ: ${e.message}`);
            return null;
        }
    }

    function generateWithGemini(prompt) {
        return new Promise((resolve, reject) => {
            if (!CONFIG.geminiApiKey) {
                reject(new Error('Gemini API Key не указан'));
                return;
            }

            const modelsToTry = [...new Set([CONFIG.geminiModel, 'gemini-flash-latest', 'gemini-flash-lite-latest'])];
            let currentModelIndex = 0;
            let lastError = '';

            function tryNextModel() {
                if (currentModelIndex >= modelsToTry.length) {
                    reject(new Error(`Все модели Gemini недоступны (${lastError})`));
                    return;
                }
                const model = modelsToTry[currentModelIndex++];

                GM_xmlhttpRequest({
                    method: 'POST',
                    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
                    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CONFIG.geminiApiKey },
                    timeout: 90000,
                    data: JSON.stringify({
                        systemInstruction: { parts: [{ text: prompt.system }] },
                        contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
                        generationConfig: {
                            temperature: CONFIG.aiTemperature,
                            maxOutputTokens: requestTokenLimit()
                        }
                    }),
                    onload: function(response) {
                        if (response.status < 200 || response.status >= 300) {
                            lastError = `${model}: HTTP ${response.status} ${response.responseText.substring(0, 200)}`;
                            addLog('info', 'System', 'Gemini', '-', `⚠️ ${lastError}`);
                            // Неверный ключ — нет смысла перебирать модели
                            if (response.status === 400 && /API key/i.test(response.responseText)) {
                                reject(new Error('Неверный API ключ Gemini'));
                                return;
                            }
                            // Регион не обслуживается — другие модели Gemini тоже не ответят
                            if (/location is not supported/i.test(response.responseText)) {
                                reject(new Error('User location is not supported'));
                                return;
                            }
                            tryNextModel();
                            return;
                        }
                        try {
                            const data = JSON.parse(response.responseText);
                            const candidate = data?.candidates?.[0];
                            const text = (candidate?.content?.parts || [])
                                .filter(p => p.text && !p.thought)
                                .map(p => p.text).join('');
                            if (!text) {
                                throw new Error(`пустой ответ (finishReason: ${candidate?.finishReason || data?.promptFeedback?.blockReason || 'n/a'})`);
                            }
                            if (candidate.finishReason === 'MAX_TOKENS') {
                                addLog('info', 'System', 'Gemini', '-', '⚠️ Ответ обрезан по лимиту токенов — увеличьте «Макс. длина»');
                            }
                            if (model !== CONFIG.geminiModel) {
                                addLog('info', 'System', 'Gemini', '-', `✅ Модель ${model} работает, сохраняю.`);
                                CONFIG.geminiModel = model;
                                GM_setValue('autoApplyGeminiModel', model);
                            }
                            resolve(cleanAiText(text));
                        } catch (e) {
                            lastError = `${model}: ${e.message}`;
                            addLog('info', 'System', 'Gemini', '-', `⚠️ ${lastError}`);
                            tryNextModel();
                        }
                    },
                    onerror: function() {
                        lastError = `${model}: сетевая ошибка`;
                        tryNextModel();
                    },
                    ontimeout: function() {
                        lastError = `${model}: таймаут`;
                        tryNextModel();
                    }
                });
            }

            tryNextModel();
        });
    }

    function generateWithClaude(prompt) {
        return new Promise((resolve, reject) => {
            if (!CONFIG.claudeApiKey) {
                reject(new Error('Claude API Key не указан'));
                return;
            }

            const model = CONFIG.claudeModel;
            const isHaiku = /haiku/.test(model);
            const body = {
                model: model,
                max_tokens: requestTokenLimit(),
                system: prompt.system,
                messages: [{ role: 'user', content: prompt.user }]
            };
            const headers = {
                'Content-Type': 'application/json',
                'x-api-key': CONFIG.claudeApiKey,
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true'
            };
            if (isHaiku) {
                // Haiku 4.5 поддерживает temperature; у Sonnet/Opus 5.x параметр убран (400).
                body.temperature = CONFIG.aiTemperature;
            } else {
                // Письмо — простая задача: минимум размышлений, быстрее и дешевле.
                body.output_config = { effort: 'low' };
                // При отказе модели запрос автоматически уйдет на запасную модель.
                body.fallbacks = 'default';
                headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
            }

            GM_xmlhttpRequest({
                method: 'POST',
                url: 'https://api.anthropic.com/v1/messages',
                headers: headers,
                timeout: 120000,
                data: JSON.stringify(body),
                onload: function(response) {
                    if (response.status < 200 || response.status >= 300) {
                        reject(new Error(`Claude HTTP ${response.status}: ${response.responseText.substring(0, 300)}`));
                        return;
                    }
                    try {
                        const data = JSON.parse(response.responseText);
                        if (data.stop_reason === 'refusal') throw new Error('модель отказалась отвечать');
                        const text = (data.content || [])
                            .filter(block => block.type === 'text')
                            .map(block => block.text).join('');
                        if (!text) throw new Error(`пустой ответ (stop_reason: ${data.stop_reason})`);
                        resolve(cleanAiText(text));
                    } catch (e) {
                        reject(new Error(`Ошибка ответа Claude: ${e.message}`));
                    }
                },
                onerror: function() { reject(new Error('Claude: сетевая ошибка')); },
                ontimeout: function() { reject(new Error('Claude: таймаут')); }
            });
        });
    }

    function generateWithQwen(prompt) {
        return new Promise((resolve, reject) => {
            if (!CONFIG.qwenApiKey) {
                reject(new Error('Qwen API Key не указан'));
                return;
            }

            // Ключи из международной консоли Alibaba Cloud работают только с dashscope-intl.
            const endpoints = [
                'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
                'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
            ];
            const saved = GM_getValue('autoApplyQwenEndpoint', '');
            if (saved && endpoints.includes(saved)) endpoints.sort((a, b) => (a === saved ? -1 : b === saved ? 1 : 0));
            let index = 0;
            let lastError = '';

            function tryEndpoint() {
                if (index >= endpoints.length) {
                    reject(new Error(lastError || 'Qwen недоступен'));
                    return;
                }
                const url = endpoints[index++];
                GM_xmlhttpRequest({
                    method: 'POST',
                    url: url,
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${CONFIG.qwenApiKey}`
                    },
                    timeout: 90000,
                    data: JSON.stringify({
                        model: CONFIG.qwenModel,
                        messages: [
                            { role: 'system', content: prompt.system },
                            { role: 'user', content: prompt.user }
                        ],
                        temperature: CONFIG.aiTemperature,
                        max_tokens: requestTokenLimit()
                    }),
                    onload: function(response) {
                        if (response.status === 401 || response.status === 403) {
                            lastError = `Qwen HTTP ${response.status}: ${response.responseText.substring(0, 200)}`;
                            tryEndpoint();
                            return;
                        }
                        if (response.status < 200 || response.status >= 300) {
                            reject(new Error(`Qwen HTTP ${response.status}: ${response.responseText.substring(0, 300)}`));
                            return;
                        }
                        try {
                            const data = JSON.parse(response.responseText);
                            const text = data?.choices?.[0]?.message?.content;
                            if (!text) throw new Error('пустой ответ');
                            GM_setValue('autoApplyQwenEndpoint', url);
                            resolve(cleanAiText(text));
                        } catch (e) {
                            reject(new Error(`Ошибка ответа Qwen: ${e.message}`));
                        }
                    },
                    onerror: function() { lastError = 'Qwen: сетевая ошибка'; tryEndpoint(); },
                    ontimeout: function() { lastError = 'Qwen: таймаут'; tryEndpoint(); }
                });
            }

            tryEndpoint();
        });
    }

    let settingsModal = null;

    // ИСПРАВЛЕНИЕ: Надежная функция переключения провайдера
    function switchProvider(providerKey) {
        CONFIG.aiProvider = providerKey;

        // Обновляем визуальное выделение карточек
        Object.keys(AI_PROVIDERS).forEach(key => {
            const card = document.getElementById(`hh-provider-card-${key}`);
            if (card) {
                if (key === providerKey) {
                    card.style.background = '#374151';
                    card.style.borderColor = '#f59e0b';
                    card.style.borderWidth = '2px';
                } else {
                    card.style.background = '#1f2937';
                    card.style.borderColor = '#374151';
                    card.style.borderWidth = '1px';
                }
            }

            // Показываем/скрываем секции с API ключами
            const section = document.getElementById(`hh-provider-${key}-section`);
            if (section) {
                section.style.display = key === providerKey ? 'block' : 'none';
            }
        });

        addLog('info', 'System', 'AI', '-', ` Выбран провайдер: ${AI_PROVIDERS[providerKey].icon} ${AI_PROVIDERS[providerKey].name}`);
    }

    function openSettingsModal() {
        if (settingsModal) {
            settingsModal.style.display = 'flex';
            renderResumeListInSettings();
            // При повторном открытии обновляем выделение
            switchProvider(CONFIG.aiProvider);
            return;
        }

        settingsModal = document.createElement('div');
        settingsModal.id = 'hh-settings-modal';
        settingsModal.style.cssText = `
            display: flex; position: fixed; top: 0; left: 0; right: 0; bottom: 0;
            background: rgba(0,0,0,0.7); z-index: 100000; align-items: center;
            justify-content: center; font-family: system-ui, -apple-system, sans-serif;
        `;

        const providerSections = Object.entries(AI_PROVIDERS).map(([key, info]) => {
            const modelsOptions = info.models.map(m =>
                `<option value="${m.id}" ${CONFIG[key + 'Model'] === m.id ? 'selected' : ''}>${m.name}</option>`
            ).join('');

            return `
                <div id="hh-provider-${key}-section" style="background: #1f2937; padding: 12px; border-radius: 6px; border: 1px solid #374151; margin-bottom: 8px; display: ${CONFIG.aiProvider === key ? 'block' : 'none'};">
                    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
                        <span style="font-size: 18px;">${info.icon}</span>
                        <strong style="color: #f3f4f6; font-size: 13px;">${info.name}</strong>
                    </div>
                    <div style="margin-bottom: 10px;">
                        <label style="display: block; color: #d1d5db; font-size: 12px; margin-bottom: 4px;">API Key:</label>
                        <input type="password" id="hh-${key}-api-key" value="${escapeHtml(CONFIG[key + 'ApiKey'])}"
                            style="width: 100%; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 6px 10px; font-family: monospace; font-size: 12px; box-sizing: border-box;"
                            placeholder="Введите ${info.name} API ключ..." />
                    </div>
                    <div>
                        <label style="display: block; color: #d1d5db; font-size: 12px; margin-bottom: 4px;">Модель:</label>
                        <select id="hh-${key}-model" style="width: 100%; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 6px 10px; font-size: 12px; box-sizing: border-box;">
                            ${modelsOptions}
                        </select>
                    </div>
                </div>
            `;
        }).join('');

        settingsModal.innerHTML = `
            <div style="background: #1f2937; border-radius: 12px; width: 720px; max-height: 90vh; overflow-y: auto; border: 1px solid #374151; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5);">
                <div style="padding: 20px; border-bottom: 1px solid #374151; display: flex; justify-content: space-between; align-items: center; position: sticky; top: 0; background: #1f2937; z-index: 10;">
                    <h2 style="margin: 0; color: #f3f4f6; font-size: 20px;">⚙️ Настройки Auto-Apply v${SCRIPT_VERSION} (Multi-AI)</h2>
                    <button id="hh-close-settings" style="background: transparent; border: none; color: #9ca3af; font-size: 24px; cursor: pointer; padding: 0; width: 32px; height: 32px;">&times;</button>
                </div>

                <div style="padding: 20px; display: flex; flex-direction: column; gap: 20px;">
                    <div style="background: #111827; padding: 16px; border-radius: 8px; border: 1px solid #374151;">
                        <label style="display: block; color: #a78bfa; font-weight: 600; margin-bottom: 8px; font-size: 14px;">📄 Управление списком резюме</label>
                        <p style="color: #9ca3af; font-size: 12px; margin-bottom: 12px;">Добавьте названия резюме, которые вы используете на hh.ru.</p>
                        <div style="display: flex; gap: 8px; margin-bottom: 12px;">
                            <input type="text" id="hh-new-resume-input" placeholder="Введите название нового резюме..."
                                style="flex: 1; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 6px; padding: 8px 12px; font-size: 13px; box-sizing: border-box;" />
                            <button id="hh-add-resume-btn" style="background: #10b981; color: white; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 600; white-space: nowrap;">➕ Добавить</button>
                        </div>
                        <div id="hh-resume-list-container" style="max-height: 200px; overflow-y: auto;"></div>
                    </div>

                    <div style="background: #111827; padding: 16px; border-radius: 8px; border: 1px solid #374151;">
                        <label style="display: block; color: #f59e0b; font-weight: 600; margin-bottom: 8px; font-size: 14px;">🤖 Выбор ИИ-провайдера</label>
                        <p style="color: #9ca3af; font-size: 12px; margin-bottom: 12px;">Кликните на карточку провайдера для выбора.</p>

                       <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 16px;" id="hh-provider-cards-container">
                            ${Object.entries(AI_PROVIDERS).map(([key, info]) => `
                                <div id="hh-provider-card-${key}"
                                    data-provider="${key}"
                                    style="background: ${CONFIG.aiProvider === key ? '#374151' : '#1f2937'}; border: ${CONFIG.aiProvider === key ? '2px solid #f59e0b' : '1px solid #374151'}; border-radius: 8px; padding: 12px; cursor: pointer; text-align: center; transition: all 0.2s;">
                                    <div style="font-size: 24px; margin-bottom: 4px;">${info.icon}</div>
                                    <div style="color: #f3f4f6; font-size: 12px; font-weight: 600;">${info.name}</div>
                                </div>
                            `).join('')}
                        </div>

                        <div id="hh-provider-api-sections">
                            ${providerSections}
                        </div>
                    </div>

                    <div style="background: #111827; padding: 16px; border-radius: 8px; border: 1px solid #374151;">
                        <label style="display: block; color: #60a5fa; font-weight: 600; margin-bottom: 8px; font-size: 14px;">👤 Ваш профессиональный профиль (для ИИ)</label>
                        <p style="color: #9ca3af; font-size: 12px; margin-bottom: 8px;">Это описание будет использоваться ИИ для генерации сопроводительных писем.</p>
                        <textarea id="hh-user-profile" style="width: 100%; min-height: 150px; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 6px; padding: 12px; font-family: inherit; font-size: 13px; resize: vertical; box-sizing: border-box;">${escapeHtml(USER_PROFILE)}</textarea>
                    </div>

                    <div style="background: #111827; padding: 16px; border-radius: 8px; border: 1px solid #374151;">
                        <label style="display: block; color: #fbbf24; font-weight: 600; margin-bottom: 8px; font-size: 14px;">❓ Данные для ответов на вопросы работодателя</label>
                        <p style="color: #9ca3af; font-size: 12px; margin-bottom: 8px;">Работодатели часто спрашивают то, чего нет в профиле. Ответы ИИ берет отсюда и из профиля; чего здесь нет — не выдумывает.</p>
                        <textarea id="hh-questions-info" placeholder="Зарплатные ожидания: от 350 000 ₽ на руки&#10;Город: Москва, готов к релокации&#10;Формат: гибрид или удаленно&#10;Готов выйти: через 2 недели&#10;Английский: B2/C1, свободное общение&#10;Гражданство: РФ, паспорт ЕС&#10;Команда: руководил командами до 40 человек&#10;Инструменты: Jira, Confluence, MS Project" style="width: 100%; min-height: 140px; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 6px; padding: 12px; font-family: inherit; font-size: 13px; resize: vertical; box-sizing: border-box;">${escapeHtml(CONFIG.questionsInfo)}</textarea>
                    </div>

                    <div style="background: #111827; padding: 16px; border-radius: 8px; border: 1px solid #374151;">
                        <label style="display: block; color: #34d399; font-weight: 600; margin-bottom: 8px; font-size: 14px;">📝 Шаблон сопроводительного письма (резервный)</label>
                        <p style="color: #9ca3af; font-size: 12px; margin-bottom: 8px;">Используется когда ИИ недоступен. Плейсхолдеры: {vacancy_title}, {company_name}</p>
                        <textarea id="hh-cover-letter-template" style="width: 100%; min-height: 120px; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 6px; padding: 12px; font-family: inherit; font-size: 13px; resize: vertical; box-sizing: border-box;">${escapeHtml(CONFIG.coverLetterTemplate)}</textarea>
                    </div>

                    <div style="background: #111827; padding: 16px; border-radius: 8px; border: 1px solid #374151;">
                        <label style="display: block; color: #f59e0b; font-weight: 600; margin-bottom: 12px; font-size: 14px;">⚙️ Общие настройки ИИ</label>
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
                            <div>
                                <label style="display: block; color: #d1d5db; font-size: 13px; margin-bottom: 6px;">
                                    Креативность (Temperature): <span id="hh-temp-value" style="color: #60a5fa;">${CONFIG.aiTemperature}</span>
                                </label>
                                <input type="range" id="hh-ai-temperature" min="0" max="1" step="0.1" value="${CONFIG.aiTemperature}" style="width: 100%;" />
                                <p style="color: #6b7280; font-size: 11px; margin-top: 4px;">0 = точно, 1 = креативно</p>
                            </div>
                            <div>
                                <label style="display: block; color: #d1d5db; font-size: 13px; margin-bottom: 6px;">
                                    Макс. длина (tokens): <span id="hh-tokens-value" style="color: #60a5fa;">${CONFIG.aiMaxTokens}</span>
                                </label>
                                <input type="range" id="hh-ai-tokens" min="400" max="2000" step="100" value="${CONFIG.aiMaxTokens}" style="width: 100%;" />
                                <p style="color: #6b7280; font-size: 11px; margin-top: 4px;">Рекомендуется: 800-1200 (русский текст «дороже» в токенах)</p>
                            </div>
                        </div>
                    </div>

                    <div style="display: flex; gap: 12px; justify-content: flex-end; padding-top: 8px;">
                        <button id="hh-reset-defaults" style="background: #374151; color: #f3f4f6; border: 1px solid #4b5563; padding: 10px 20px; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 500;">🔄 Сбросить</button>
                        <button id="hh-save-settings" style="background: #10b981; color: white; border: none; padding: 10px 24px; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: 600;">💾 Сохранить настройки</button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(settingsModal);

               renderResumeListInSettings();

        // Инициализация правильного выделения при открытии
        switchProvider(CONFIG.aiProvider);

        // ИСПРАВЛЕНИЕ: Назначаем обработчики клика через addEventListener
        Object.keys(AI_PROVIDERS).forEach(key => {
            const card = document.getElementById(`hh-provider-card-${key}`);
            if (card) {
                card.addEventListener('click', () => {
                    switchProvider(key);
                });
                // Добавляем визуальный feedback при наведении
                card.addEventListener('mouseenter', () => {
                    if (CONFIG.aiProvider !== key) {
                        card.style.background = '#2d3748';
                    }
                });
                card.addEventListener('mouseleave', () => {
                    if (CONFIG.aiProvider !== key) {
                        card.style.background = '#1f2937';
                    }
                });
            }
        });

        document.getElementById('hh-close-settings').addEventListener('click', () => {
            settingsModal.style.display = 'none';
        });

        document.getElementById('hh-add-resume-btn').addEventListener('click', () => {
            const input = document.getElementById('hh-new-resume-input');
            const newResume = input.value.trim();
            if (addResume(newResume)) {
                input.value = '';
                renderResumeListInSettings();
                updateResumeSelect();
                addLog('info', 'System', 'Resume', '-', `✅ Добавлено резюме: ${newResume}`);
            } else {
                alert('Введите уникальное название резюме!');
            }
        });

        document.getElementById('hh-new-resume-input').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') document.getElementById('hh-add-resume-btn').click();
        });

        document.getElementById('hh-ai-temperature').addEventListener('input', (e) => {
            document.getElementById('hh-temp-value').textContent = e.target.value;
        });

        document.getElementById('hh-ai-tokens').addEventListener('input', (e) => {
            document.getElementById('hh-tokens-value').textContent = e.target.value;
        });

        document.getElementById('hh-save-settings').addEventListener('click', () => {
            USER_PROFILE = document.getElementById('hh-user-profile').value;
            GM_setValue('autoApplyUserProfile', USER_PROFILE);

            CONFIG.questionsInfo = document.getElementById('hh-questions-info').value;
            GM_setValue('autoApplyQuestionsInfo', CONFIG.questionsInfo);

            CONFIG.coverLetterTemplate = document.getElementById('hh-cover-letter-template').value;
            GM_setValue('autoApplyCoverLetterTemplate', CONFIG.coverLetterTemplate);

            // Сохраняем текущего провайдера
            GM_setValue('autoApplyAiProvider', CONFIG.aiProvider);

            Object.keys(AI_PROVIDERS).forEach(key => {
                const apiKeyInput = document.getElementById(`hh-${key}-api-key`);
                const modelSelect = document.getElementById(`hh-${key}-model`);
                if (apiKeyInput) {
                    CONFIG[key + 'ApiKey'] = apiKeyInput.value;
                    GM_setValue(`autoApply${key.charAt(0).toUpperCase() + key.slice(1)}ApiKey`, apiKeyInput.value);
                }
                if (modelSelect) {
                    CONFIG[key + 'Model'] = modelSelect.value;
                    GM_setValue(`autoApply${key.charAt(0).toUpperCase() + key.slice(1)}Model`, modelSelect.value);
                }
            });

            CONFIG.aiTemperature = parseFloat(document.getElementById('hh-ai-temperature').value);
            CONFIG.aiMaxTokens = parseInt(document.getElementById('hh-ai-tokens').value);
            GM_setValue('autoApplyAiTemperature', CONFIG.aiTemperature);
            GM_setValue('autoApplyAiMaxTokens', CONFIG.aiMaxTokens);

            addLog('info', 'System', 'Settings', '-', `✅ Настройки сохранены. ИИ: ${AI_PROVIDERS[CONFIG.aiProvider].icon} ${AI_PROVIDERS[CONFIG.aiProvider].name} (${CONFIG[CONFIG.aiProvider + 'Model']})`);

            const btn = document.getElementById('hh-save-settings');
            const originalText = btn.textContent;
            btn.textContent = '✓ Сохранено!';
            btn.style.background = '#059669';

            setTimeout(() => {
                btn.textContent = originalText;
                btn.style.background = '#10b981';
                settingsModal.style.display = 'none';
                updatePanelUI();
            }, 1000);
        });

        document.getElementById('hh-reset-defaults').addEventListener('click', () => {
            if (confirm('Сбросить все настройки к значениям по умолчанию?')) {
                document.getElementById('hh-user-profile').value = `PMP сертифицированный руководитель проектов с 10+ летним опытом управления IT-программами в международных корпорациях:
- Alcoa (аэрокосмический сектор, ключевой поставщик Boeing)
- Nestle (портфель 30+ digital-проектов, бюджет 150+ млн руб)
- Северсталь Tech Lab (Industrial AI, успешный вывод CV-систем в production)
Опыт параллельного ведения масштабных программ, управление стейкхолдерами, повышение velocity команды на 20% после Scrum-трансформации. Свободный английский, паспорт ЕС, полная готовность к релокации.`;
                document.getElementById('hh-cover-letter-template').value = "Здравствуйте!\n\nМеня очень заинтересовала ваша вакансия \"{vacancy_title}\" в компании \"{company_name}\".\n\nЯ — сертифицированный руководитель проектов (PMP) с более чем 10-летним опытом управления IT-программами в крупнейших международных корпорациях (Alcoa, Nestle, Северсталь Тех Лаб). Имею опыт внедрения Industrial AI, управления портфелем из 30+ проектов и повышения velocity команды на 20%.\n\nОбладаю паспортом ЕС, свободным английским и полностью готов к релокации.\n\nБуду рад обсудить подробности на собеседовании!\n\nС уважением,\nКандидат";
                document.getElementById('hh-ai-temperature').value = 0.7;
                document.getElementById('hh-temp-value').textContent = '0.7';
                document.getElementById('hh-ai-tokens').value = 1000;
                document.getElementById('hh-tokens-value').textContent = '1000';
                RESUME_LIST = [...DEFAULT_RESUMES];
                saveResumeList();
                renderResumeListInSettings();
                updateResumeSelect();
            }
        });

        settingsModal.addEventListener('click', (e) => {
            if (e.target === settingsModal) settingsModal.style.display = 'none';
        });
    }

    let panelElement = null;

    function initUI() {
        if (document.getElementById('hh-auto-apply-panel')) return;

        panelElement = document.createElement('div');
        panelElement.id = 'hh-auto-apply-panel';
        panelElement.style.cssText = `
            position: fixed; bottom: 20px; right: 20px; width: 380px; max-height: min(720px, calc(100vh - 20px));
            background: #111827; color: #f3f4f6; border-radius: 12px;
            box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5); font-family: system-ui, -apple-system, sans-serif;
            font-size: 13px; z-index: 99999; border: 1px solid #374151; display: flex;
            flex-direction: column; overflow: hidden;
        `;

        const currentProvider = AI_PROVIDERS[CONFIG.aiProvider];
        const currentModel = CONFIG[CONFIG.aiProvider + 'Model'];

        panelElement.innerHTML = `
            <div style="background: #1f2937; padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #374151; cursor: move; user-select: none; touch-action: none;" id="hh-panel-header" title="Перетащите, чтобы переместить. Двойной клик — вернуть в угол">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span style="background: #ef4444; width: 8px; height: 8px; border-radius: 50%; display: inline-block;" id="hh-status-indicator"></span>
                    <strong style="font-size: 14px;">HH Auto-Apply v${SCRIPT_VERSION}</strong>
                </div>
                <div style="display: flex; gap: 6px;">
                    <button id="hh-btn-settings" style="background: #374151; border: 1px solid #4b5563; color: white; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 11px;">⚙️ Настройки</button>
                    <button id="hh-btn-dock" title="Переместить к другому краю экрана" style="background: #374151; border: 1px solid #4b5563; color: white; padding: 2px 8px; border-radius: 4px; cursor: pointer; font-size: 11px;">⇄</button>
                    <button id="hh-toggle-minimize" title="Свернуть / развернуть" style="background: #374151; border: 1px solid #4b5563; color: white; padding: 2px 8px; border-radius: 4px; cursor: pointer; font-size: 11px;">_</button>
                    <button id="hh-btn-reset" title="Очистить статистику и лог (дневной лимит не трогает)" style="background: #374151; border: 1px solid #4b5563; color: white; padding: 2px 8px; border-radius: 4px; cursor: pointer; font-size: 11px;">🗑</button>
                </div>
            </div>

            <div style="padding: 12px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; flex: 1; min-height: 0;" id="hh-panel-body">
                <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; text-align: center; background: #1f2937; padding: 10px; border-radius: 8px;">
                    <div><div style="color: #9ca3af; font-size: 10px; text-transform: uppercase;">Scanned</div><strong id="hh-stat-scanned" style="font-size: 16px; color: #60a5fa;">0</strong></div>
                    <div><div style="color: #9ca3af; font-size: 10px; text-transform: uppercase;">Applied</div><strong id="hh-stat-applied" style="font-size: 16px; color: #10b981;">0</strong></div>
                    <div><div style="color: #9ca3af; font-size: 10px; text-transform: uppercase;">Skipped</div><strong id="hh-stat-skipped" style="font-size: 16px; color: #f87171;">0</strong></div>
                </div>

                <div style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px;">
                    <div style="font-weight: 600; margin-bottom: 6px; color: #818cf8;">⚙️ Текущие настройки:</div>
                    <div style="display: flex; flex-direction: column; gap: 4px; color: #d1d5db;">
                        <div>🤖 <strong>ИИ:</strong> <span style="color: #fbbf24;" id="hh-active-ai-display">${currentProvider.icon} ${currentProvider.name} (${currentModel})</span></div>
                        <div>📄 <strong>Резюме:</strong> <span style="color: #60a5fa;" id="hh-active-resume-text">${escapeHtml(CONFIG.selectedResumeTitle)}</span></div>
                        <div>✉️ <strong>Письмо:</strong> <span style="color: #34d399;" id="hh-active-mode-text">${CONFIG.coverLetterMode === 'ai' ? 'Умный ИИ' : 'Статический шаблон'}</span></div>
                    </div>
                </div>

                <div style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px; display: flex; flex-direction: column; gap: 6px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                        <label for="hh-input-limit" style="font-weight: 600; color: #f472b6;">🎯 Дневной лимит откликов:</label>
                        <input type="number" id="hh-input-limit" min="1" max="500" value="${CONFIG.applyLimit}" style="width: 64px; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 3px 6px; font-size: 12px;" />
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <div style="flex: 1; height: 6px; background: #374151; border-radius: 3px; overflow: hidden;">
                            <div id="hh-limit-bar" style="height: 100%; width: 0%; background: #10b981;"></div>
                        </div>
                        <span style="color: #d1d5db; white-space: nowrap;">Сегодня: <strong id="hh-limit-today">0</strong> / <span id="hh-limit-max">${CONFIG.applyLimit}</span></span>
                        <button id="hh-btn-reset-limit" title="Сбросить счетчик за сегодня" style="background: #374151; border: 1px solid #4b5563; color: white; padding: 2px 8px; border-radius: 4px; cursor: pointer; font-size: 11px;">↺ Сбросить</button>
                    </div>
                    <span style="color: #6b7280; font-size: 10px;">Счетчик обнуляется автоматически каждый день или вручную кнопкой «Сбросить».</span>
                </div>

                <div style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px; display: flex; flex-direction: column; gap: 4px;">
                    <label style="font-weight: 600; color: #818cf8;">✉️ Режим сопроводительного письма:</label>
                    <select id="hh-select-mode" style="background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 4px; outline: none; width: 100%; cursor: pointer;">
                        <option value="ai" ${CONFIG.coverLetterMode === 'ai' ? 'selected' : ''}>Умный ИИ (анализ описания вакансии)</option>
                        <option value="template" ${CONFIG.coverLetterMode === 'template' ? 'selected' : ''}>Статический шаблон</option>
                    </select>
                </div>

                <div id="hh-template-panel" style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px; display: ${CONFIG.coverLetterMode === 'template' ? 'flex' : 'none'}; flex-direction: column; gap: 6px;">
                    <label style="font-weight: 600; color: #34d399;"> Шаблон письма:</label>
                    <textarea id="hh-template-input" style="background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 6px; outline: none; width: 100%; min-height: 80px; font-family: inherit; resize: vertical;"></textarea>
                </div>

                <div id="hh-active-ai-panel" style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px; display: ${CONFIG.coverLetterMode === 'ai' ? 'flex' : 'none'}; flex-direction: column; gap: 6px;">
                    <label class="hh-ai-provider-label" style="font-weight: 600; color: #f59e0b;">🤖 Активный ИИ: ${currentProvider.icon} ${currentProvider.name}</label>
                    <span class="hh-ai-model-span" style="color: #9ca3af; font-size: 10px;">Модель: ${currentModel}</span>
                    <span style="color: #9ca3af; font-size: 10px;">Нажмите "⚙️ Настройки" для смены провайдера и API ключей</span>
                </div>

                <div style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px; display: flex; flex-direction: column; gap: 4px;">
                    <label style="font-weight: 600; color: #818cf8;">📄 Резюме для отклика:</label>
                    <select id="hh-select-resume" style="background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 4px; outline: none; width: 100%; cursor: pointer;"></select>
                </div>

                <div style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px; display: flex; flex-direction: column; gap: 4px;">
                    <label style="font-weight: 600; color: #fbbf24;">❓ При вопросах работодателя:</label>
                    <select id="hh-select-questions" style="background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 4px; outline: none; width: 100%; cursor: pointer;">
                        <option value="notify" ${CONFIG.questionsAction === 'notify' ? 'selected' : ''}>Заполнить ответы ИИ и ждать моей проверки (звук)</option>
                        <option value="skip" ${CONFIG.questionsAction === 'skip' ? 'selected' : ''}>Пропускать такие вакансии</option>
                    </select>
                    <label style="display: flex; align-items: center; gap: 6px; color: #d1d5db; cursor: pointer; margin-top: 2px;">
                        <input type="checkbox" id="hh-check-q-timeout" ${CONFIG.questionsTimeoutOn ? 'checked' : ''} style="cursor: pointer;" />
                        Пропускать, если я не ответил за
                        <input type="number" id="hh-input-q-timeout" min="1" max="120" value="${CONFIG.questionsTimeoutMin}" style="width: 42px; background: #374151; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 2px 4px;" />
                        мин
                    </label>
                    <div style="color: #9ca3af;">Без галочки скрипт ждет, пока вы сами не нажмете «Откликнуться».</div>
                </div>

                <div style="background: #1f2937; padding: 10px; border-radius: 8px; font-size: 11px; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                    <label style="font-weight: 600; color: #38bdf8; display: flex; align-items: center; gap: 4px; cursor: pointer;" for="hh-check-region">
                        🌍 Подтверждать переезд / др. регион
                    </label>
                    <input type="checkbox" id="hh-check-region" ${CONFIG.autoConfirmRegion ? 'checked' : ''} style="cursor: pointer; width: 14px; height: 14px;" />
                </div>

                <button id="hh-btn-toggle" style="background: #10b981; color: white; border: none; font-weight: bold; font-size: 14px; padding: 12px; border-radius: 8px; cursor: pointer; transition: background 0.2s; width: 100%;">
                    RUN AUTO-APPLY
                </button>

                <div style="display: flex; flex-direction: column; gap: 4px;">
                    <div style="display: flex; justify-content: space-between; align-items: center;">
                        <strong style="color: #9ca3af;">Log</strong>
                        <button id="hh-btn-diag" title="Сохранить разметку формы отклика и то, что распознал скрипт — пришлите файл разработчику" style="background: transparent; border: none; color: #fbbf24; cursor: pointer; text-decoration: underline; font-size: 11px;">🩺 Диагностика</button>
                        <button id="hh-btn-export" style="background: transparent; border: none; color: #60a5fa; cursor: pointer; text-decoration: underline; font-size: 11px;">Export CSV</button>
                    </div>
                    <div id="hh-log-console" style="background: #000; height: 110px; padding: 6px; border-radius: 6px; font-family: monospace; font-size: 10px; overflow-y: auto; border: 1px solid #374151; color: #34d399; line-height: 1.4;"></div>
                </div>
            </div>
        `;

        document.body.appendChild(panelElement);
        updateResumeSelect();

        document.getElementById('hh-btn-toggle').addEventListener('click', toggleScriptState);
        document.getElementById('hh-btn-reset').addEventListener('click', resetScriptStats);
        document.getElementById('hh-btn-export').addEventListener('click', exportLogsToCSV);
        document.getElementById('hh-btn-diag').addEventListener('click', exportDiagnostics);
        document.getElementById('hh-toggle-minimize').addEventListener('click', toggleMinimize);
        document.getElementById('hh-btn-dock').addEventListener('click', dockToOtherSide);

        document.getElementById('hh-input-limit').addEventListener('change', (e) => {
            const value = parseInt(e.target.value, 10);
            if (!Number.isFinite(value) || value < 1) {
                e.target.value = CONFIG.applyLimit;
                return;
            }
            CONFIG.applyLimit = Math.min(value, 500);
            e.target.value = CONFIG.applyLimit;
            GM_setValue('autoApplyDailyLimit', CONFIG.applyLimit);
            updatePanelUI();
            addLog('info', 'System', 'Engine', '-', `🎯 Дневной лимит: ${CONFIG.applyLimit}`);
        });

        document.getElementById('hh-btn-reset-limit').addEventListener('click', () => {
            if (confirm(`Сбросить счетчик откликов за сегодня (${state.todayApplied})?`)) resetDailyCounter();
        });
        document.getElementById('hh-btn-settings').addEventListener('click', openSettingsModal);

        document.getElementById('hh-select-resume').addEventListener('change', (e) => {
            CONFIG.selectedResumeTitle = e.target.value;
            GM_setValue('autoApplySelectedResume', e.target.value);
            document.getElementById('hh-active-resume-text').textContent = e.target.value;
            addLog('info', 'System', 'Resume', '-', `Выбрано резюме: ${e.target.value}`);
        });

        document.getElementById('hh-select-mode').addEventListener('change', (e) => {
            CONFIG.coverLetterMode = e.target.value;
            GM_setValue('autoApplyCoverLetterMode', e.target.value);
            document.getElementById('hh-template-panel').style.display = e.target.value === 'template' ? 'flex' : 'none';
            document.getElementById('hh-active-ai-panel').style.display = e.target.value === 'ai' ? 'flex' : 'none';
            document.getElementById('hh-active-mode-text').textContent = e.target.value === 'ai' ? 'Умный ИИ' : 'Статический шаблон';
        });

        document.getElementById('hh-template-input').value = CONFIG.coverLetterTemplate;
        document.getElementById('hh-template-input').addEventListener('input', (e) => {
            CONFIG.coverLetterTemplate = e.target.value;
            GM_setValue('autoApplyCoverLetterTemplate', e.target.value);
        });

        document.getElementById('hh-select-questions').addEventListener('change', (e) => {
            CONFIG.questionsAction = e.target.value;
            GM_setValue('autoApplyQuestionsAction', e.target.value);
        });
        document.getElementById('hh-check-q-timeout').addEventListener('change', (e) => {
            CONFIG.questionsTimeoutOn = e.target.checked;
            GM_setValue('autoApplyQuestionsTimeoutOn', CONFIG.questionsTimeoutOn);
        });
        document.getElementById('hh-input-q-timeout').addEventListener('change', (e) => {
            const v = Math.min(120, Math.max(1, parseInt(e.target.value, 10) || 4));
            e.target.value = v;
            CONFIG.questionsTimeoutMin = v;
            GM_setValue('autoApplyQuestionsTimeoutMin', v);
        });

        document.getElementById('hh-check-region').addEventListener('change', (e) => {
            CONFIG.autoConfirmRegion = e.target.checked;
            GM_setValue('autoApplyAutoConfirmRegion', e.target.checked);
        });

        const header = document.getElementById('hh-panel-header');
        makePanelDraggable(panelElement, header);
        header.addEventListener('dblclick', (e) => {
            if (e.target.closest('button')) return;
            resetPanelPosition();
        });
        restorePanelPosition();
        if (GM_getValue('autoApplyPanelMinimized', false)) toggleMinimize();
        window.addEventListener('resize', () => clampPanelIntoView(true));
        updatePanelUI();
    }

    let isMinimized = false;
    function toggleMinimize() {
        const body = document.getElementById('hh-panel-body');
        const toggleBtn = document.getElementById('hh-toggle-minimize');
        isMinimized = !isMinimized;
        body.style.display = isMinimized ? 'none' : 'flex';
        toggleBtn.textContent = isMinimized ? '▢' : '_';
        GM_setValue('autoApplyPanelMinimized', isMinimized);
        clampPanelIntoView(true);
    }

    // --- Положение панели: перетаскивание, прилипание к краям, запоминание ---

    function setPanelPosition(left, top) {
        const maxLeft = Math.max(0, window.innerWidth - panelElement.offsetWidth);
        const maxTop = Math.max(0, window.innerHeight - panelElement.offsetHeight);
        left = Math.min(Math.max(0, left), maxLeft);
        top = Math.min(Math.max(0, top), maxTop);
        panelElement.style.left = left + 'px';
        panelElement.style.top = top + 'px';
        panelElement.style.right = 'auto';
        panelElement.style.bottom = 'auto';
        return { left, top };
    }

    function savePanelPosition() {
        const rect = panelElement.getBoundingClientRect();
        GM_setValue('autoApplyPanelPos', JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) }));
    }

    function restorePanelPosition() {
        try {
            const pos = JSON.parse(GM_getValue('autoApplyPanelPos', 'null'));
            if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) setPanelPosition(pos.left, pos.top);
        } catch (e) { /* позиция по умолчанию */ }
    }

    function resetPanelPosition() {
        panelElement.style.left = 'auto';
        panelElement.style.top = 'auto';
        panelElement.style.right = '20px';
        panelElement.style.bottom = '20px';
        GM_setValue('autoApplyPanelPos', 'null');
    }

    // Если панель вылезла за экран (сворачивание, смена размера окна) — возвращаем ее в видимую область
    function clampPanelIntoView(persist) {
        if (!panelElement || panelElement.style.left === '' || panelElement.style.left === 'auto') return;
        const rect = panelElement.getBoundingClientRect();
        setPanelPosition(rect.left, rect.top);
        if (persist) savePanelPosition();
    }

    function dockToOtherSide() {
        const rect = panelElement.getBoundingClientRect();
        const margin = 20;
        const isOnRight = rect.left + rect.width / 2 > window.innerWidth / 2;
        const left = isOnRight ? margin : window.innerWidth - rect.width - margin;
        setPanelPosition(left, rect.top);
        savePanelPosition();
    }

    function makePanelDraggable(panel, handle) {
        let dragging = false;
        let offsetX = 0, offsetY = 0;
        let pendingX = 0, pendingY = 0, frame = 0;
        const SNAP = 24; // прилипание к краю экрана, px

        handle.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || e.target.closest('button, select, input, textarea')) return;
            const rect = panel.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;
            dragging = true;
            handle.setPointerCapture(e.pointerId);
            panel.style.opacity = '0.92';
            e.preventDefault();
        });

        handle.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            pendingX = e.clientX - offsetX;
            pendingY = e.clientY - offsetY;
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                const w = panel.offsetWidth, h = panel.offsetHeight;
                let x = pendingX, y = pendingY;
                if (x < SNAP) x = 0;
                if (y < SNAP) y = 0;
                if (window.innerWidth - (x + w) < SNAP) x = window.innerWidth - w;
                if (window.innerHeight - (y + h) < SNAP) y = window.innerHeight - h;
                setPanelPosition(x, y);
            });
        });

        const endDrag = (e) => {
            if (!dragging) return;
            dragging = false;
            if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
            panel.style.opacity = '';
            savePanelPosition();
        };
        handle.addEventListener('pointerup', endDrag);
        handle.addEventListener('pointercancel', endDrag);
    }

    function toggleScriptState() {
        state.active = !state.active;
        saveState();
        if (state.active) {
            addLog('info', 'System', 'Engine', '-', `Smart Auto-Apply v${SCRIPT_VERSION} started (ИИ: ${AI_PROVIDERS[CONFIG.aiProvider].name})`);
            // Новый запуск идет с начала текущей выдачи. Раньше список обработанных вакансий жил вечно,
            // и первые карточки молча пропускались — казалось, что скрипт начинает с середины.
            // Вакансии, где отклик уже есть, hh.ru помечает сам — они пропустятся по кнопке «Вы откликнулись».
            GM_setValue(PROCESSED_IDS_KEY, '[]');
            if (isSearchPage()) GM_setValue(LIST_URL_KEY, location.href);
            runScannerLifecycle();
        } else {
            addLog('info', 'System', 'Engine', '-', 'Auto-Apply paused');
        }
    }

    function resetScriptStats() {
        if (confirm('Очистить статистику и лог? (Счетчик дневного лимита не изменится)')) {
            state.scanned = 0; state.applied = 0; state.skipped = 0; state.logs = [];
            saveState();
        }
    }

    function updatePanelUI() {
        if (!panelElement) return;
        const btnToggle = document.getElementById('hh-btn-toggle');
        const indicator = document.getElementById('hh-status-indicator');
        if (state.active) {
            btnToggle.textContent = 'PAUSE AUTO-APPLY';
            btnToggle.style.background = '#dc2626';
            indicator.style.background = '#10b981';
        } else {
            btnToggle.textContent = 'RUN AUTO-APPLY';
            btnToggle.style.background = '#10b981';
            indicator.style.background = '#ef4444';
        }
        document.getElementById('hh-stat-scanned').textContent = state.scanned;
        document.getElementById('hh-stat-applied').textContent = state.applied;
        document.getElementById('hh-stat-skipped').textContent = state.skipped;

        ensureToday();
        const limitToday = document.getElementById('hh-limit-today');
        if (limitToday) {
            limitToday.textContent = state.todayApplied;
            document.getElementById('hh-limit-max').textContent = CONFIG.applyLimit;
            const pct = Math.min(100, Math.round(state.todayApplied / CONFIG.applyLimit * 100));
            const bar = document.getElementById('hh-limit-bar');
            bar.style.width = pct + '%';
            bar.style.background = pct >= 100 ? '#dc2626' : pct >= 80 ? '#f59e0b' : '#10b981';
        }

        const currentProvider = AI_PROVIDERS[CONFIG.aiProvider];
        const currentModel = CONFIG[CONFIG.aiProvider + 'Model'];

        const activeAiDisplay = document.getElementById('hh-active-ai-display');
        if (activeAiDisplay) activeAiDisplay.textContent = `${currentProvider.icon} ${currentProvider.name} (${currentModel})`;

        const activeResumeText = document.getElementById('hh-active-resume-text');
        if (activeResumeText) activeResumeText.textContent = CONFIG.selectedResumeTitle;

        const activeAiPanel = document.getElementById('hh-active-ai-panel');
        if (activeAiPanel && CONFIG.coverLetterMode === 'ai') {
            const providerLabel = activeAiPanel.querySelector('.hh-ai-provider-label');
            const modelSpan = activeAiPanel.querySelector('.hh-ai-model-span');
            if (providerLabel) providerLabel.innerHTML = `🤖 Активный ИИ: ${currentProvider.icon} ${currentProvider.name}`;
            if (modelSpan) modelSpan.textContent = `Модель: ${currentModel}`;
        }

        const consoleEl = document.getElementById('hh-log-console');
        if (consoleEl) {
            consoleEl.innerHTML = state.logs.map(log => {
                let color = '#34d399';
                if (log.status === 'applied') color = '#10b981';
                if (log.status === 'skipped') color = '#f87171';
                if (log.status === 'matched') color = '#60a5fa';
                return `<div style="margin-bottom: 4px; color: ${color};">[${escapeHtml(log.timestamp)}] ${escapeHtml(log.status.toUpperCase())}: ${escapeHtml(log.title)} - ${escapeHtml(log.reason || 'processed')}</div>`;
            }).join('') || '<div style="color: #6b7280; text-align: center; margin-top: 20px;">Нет записей</div>';
        }
    }

    async function runScannerLifecycle(emptyRetries = 0) {
        if (!state.active) return;
        if (!isSearchPage()) { returnToList(); return; }
        GM_setValue(LIST_URL_KEY, location.href);
        if (isDailyLimitReached()) {
            stopOnDailyLimit();
            return;
        }

        const cards = document.querySelectorAll('[data-qa="vacancy-serp__vacancy"], [data-qa="serp-item"], .serp-item, .vacancy-card');
        if (cards.length === 0) {
            // На странице выдачи без карточек не ждем вечно: 30 секунд и остановка с понятной причиной
            if (/\/search\//.test(location.pathname) && emptyRetries >= 6) {
                addLog('info', 'Page Scan', 'Engine', '-', '⚠️ На странице нет карточек вакансий. Остановка.');
                state.active = false;
                saveState();
                return;
            }
            setTimeout(() => { if (state.active) runScannerLifecycle(emptyRetries + 1); }, 5000);
            return;
        }

        let alreadyDone = 0;
        let alreadyDoneLogged = false;
        for (let i = 0; i < cards.length; i++) {
            if (!state.active) return;
            // Лимит проверяем перед каждой вакансией, а не только при старте страницы
            if (isDailyLimitReached()) {
                stopOnDailyLimit();
                return;
            }
            const card = cards[i];
            if (card.dataset.hhAutoScanned === 'true') continue;
            card.dataset.hhAutoScanned = 'true';

            // Вакансии, которые уже обрабатывали (например, до возврата со страницы отклика), пропускаем молча
            const cardLink = Array.from(card.querySelectorAll('a[href*="/vacancy/"]')).find(a => getVacancyId(a.href));
            if (cardLink && getProcessedIds().includes(getVacancyId(cardLink.href))) { alreadyDone++; continue; }
            if (alreadyDone && !alreadyDoneLogged) {
                alreadyDoneLogged = true;
                addLog('info', 'Page Scan', 'Engine', '-', `⏩ Пропущено уже обработанных в этом запуске: ${alreadyDone}`);
            }

            state.scanned++; saveState();

            const titleEl = card.querySelector('[data-qa="serp-item__title"], [data-qa="vacancy-serp__vacancy-title"], .serp-item__title, a.bloko-link, [data-qa="vacancy-card-title"]');
            const title = titleEl ? titleEl.textContent.trim() : 'Vacancy';
            const companyEl = card.querySelector('[data-qa="vacancy-serp__vacancy-employer"], .vacancy-serp-item__meta-info-company, [data-qa="serp-item__employer"], [data-qa="vacancy-card-employer"]');
            const company = companyEl ? companyEl.textContent.replace(/\s+/g, ' ').trim() : 'Employer';
            const salaryEl = card.querySelector('[data-qa="vacancy-serp__vacancy-compensation"], .vacancy-serp-item__sidebar, [data-qa="serp-item__compensation"], [data-qa="vacancy-card-compensation"]');
            const salary = salaryEl ? salaryEl.textContent.trim() : 'Not Specified';

            card.style.border = '2px solid rgba(16, 185, 129, 0.8)';
            card.style.background = 'rgba(16, 185, 129, 0.05)';
            card.style.position = 'relative';

            const badge = document.createElement('div');
            badge.style.cssText = 'background: #10b981; color: white; padding: 2px 6px; font-size: 10px; font-weight: bold; position: absolute; border-radius: 4px; top: -10px; left: 10px; z-index: 10;';
            badge.textContent = 'SMART MATCH';
            card.insertBefore(badge, card.firstChild);

            const applyBtn = card.querySelector('[data-qa="vacancy-serp__vacancy_response"], [data-qa="serp-item__response"], .vacancy-serp-actions a, button.bloko-button_primary, [data-qa="vacancy-card-response-button"]');

            if (applyBtn) {
                const buttonText = applyBtn.textContent.trim().toLowerCase();
                if (buttonText.includes('вы откликнулись') || buttonText.includes('сообщение отправлено')) {
                    addLog('skipped', title, company, salary, 'Уже откликнулись');
                    state.skipped++; saveState(); continue;
                }

                const delay = Math.floor(Math.random() * (CONFIG.delayMaxMs - CONFIG.delayMinMs + 1) + CONFIG.delayMinMs);
                addLog('matched', title, company, salary, `Анализ и отклик через ${(delay/1000).toFixed(1)}с...`);
                await new Promise(resolve => setTimeout(resolve, delay));

                if (!state.active) return;

                // Раньше брался первый a.bloko-link, которым часто оказывалась ссылка на работодателя,
                // и ИИ получал описание компании вместо вакансии (или ничего).
                const vacancyLink = card.querySelector('a[data-qa="serp-item__title"]') ||
                    Array.from(card.querySelectorAll('a[href*="/vacancy/"]')).find(a => getVacancyId(a.href));
                const vacancyUrl = vacancyLink ? vacancyLink.href : null;
                const vacancyId = getVacancyId(vacancyUrl) || getVacancyId(applyBtn.getAttribute('href'));

                // Письмо готовим ДО открытия формы: генерация может занять десятки секунд
                // и не должна съедать таймаут модального окна.
                const prepared = await prepareCoverLetter(title, company, vacancyUrl);
                if (!state.active) return;
                markVacancyProcessed(vacancyId);

                // Если hh.ru откроет отдельную страницу отклика — передаем туда письмо и адрес возврата
                GM_setValue(PENDING_RESPONSE_KEY, JSON.stringify({
                    vacancyId, title, company, letter: prepared.letter, description: prepared.description,
                    returnUrl: location.href, ts: Date.now()
                }));

                applyBtn.click();
                addLog('info', title, company, salary, 'Открытие формы отклика...');

                const result = await handleResponseModalLifecycle(title, company, prepared.letter, prepared.description);
                if (result === 'response-page') return; // дальше работает handleResponsePage
                await new Promise(resolve => setTimeout(resolve, 2000));
            } else {
                addLog('skipped', title, company, salary, 'Кнопка отклика не найдена');
                state.skipped++; saveState();
            }
        }
        if (!state.active) return;
        // Раньше на этом месте скрипт просто замирал: кнопка «PAUSE» горит, а откликов нет.
        // Теперь переходим на следующую страницу выдачи, а если ее нет — честно останавливаемся.
        const nextUrl = findNextPageUrl();
        if (nextUrl) {
            addLog('info', 'Page Scan', 'Engine', '-', 'Страница обработана. Перехожу на следующую страницу выдачи...');
            setTimeout(() => { if (state.active) location.href = nextUrl; }, 3000);
            return;
        }
        addLog('info', 'Page Scan', 'Engine', '-', '🏁 Вакансии в выдаче закончились. Остановка. Измените поиск или фильтры и нажмите START.');
        state.active = false;
        saveState();
    }

    function findNextPageUrl() {
        let next = document.querySelector('a[data-qa="pager-next"]');
        if (!next) {
            next = Array.from(document.querySelectorAll('a[href*="page="]'))
                .find(a => /^(дальше|далее|следующая)/i.test((a.textContent || '').trim()));
        }
        if (!next || !next.href || next.href === location.href) return null;
        return next.href;
    }

    // Возвращает { letter, description }: описание пригодится для ответов на вопросы работодателя
    async function prepareCoverLetter(jobTitle, companyName, vacancyUrl) {
        if (CONFIG.coverLetterMode !== 'ai') return { letter: fillTemplate(jobTitle, companyName), description: '' };

        const currentApiKey = CONFIG[CONFIG.aiProvider + 'ApiKey'];
        if (!currentApiKey) {
            addLog('info', jobTitle, companyName, '-', `⚠️ API ключ ${AI_PROVIDERS[CONFIG.aiProvider].name} не указан. Использую шаблон.`);
            return { letter: fillTemplate(jobTitle, companyName), description: '' };
        }

        addLog('info', jobTitle, companyName, '-', '📥 Загрузка описания вакансии...');
        const description = await fetchVacancyDescription(vacancyUrl);
        if (!description) {
            addLog('info', jobTitle, companyName, '-', '⚠️ Описание не получено — письмо будет только по названию вакансии');
        }

        const aiLetter = await generateAICoverLetter(jobTitle, companyName, description);
        if (aiLetter) {
            addLog('info', jobTitle, companyName, '-', '✅ Письмо под вакансию сгенерировано');
            return { letter: aiLetter, description };
        }
        addLog('info', jobTitle, companyName, '-', '⚠️ Ошибка ИИ. Использую шаблон.');
        return { letter: fillTemplate(jobTitle, companyName), description };
    }

    async function handleResponseModalLifecycle(jobTitle, companyName, preparedLetter, vacancyDescription) {
        const MODAL_TIMEOUT = 60000;
        const startTime = Date.now();

        return new Promise((resolve) => {
            let attempt = 0;
            let hasConfirmedRegion = false;
            let hasSelectedResume = false;
            let resumeResult = 'none';
            let hasClickedCoverLetterButton = false;
            let hasToggledLetter = false;
            let hasWrittenLetter = false;
            let hasSubmitted = false;
            let isProcessingTick = false;
            let letterWriteAttempts = 0;
            let ticksWithoutModal = 0;
            let timeoutWarningShown = false;

            function findActiveModal() {
                let m = document.querySelector('[data-qa="vacancy-response-popup"]');
                if (m) return m;
                const knownButtons = document.querySelectorAll('[data-qa="vacancy-response-submit-button"], [data-qa="relocation-warning-confirm"], [data-qa="vacancy-response-letter-toggle"], [data-qa="vacancy-response-letter-add"]');
                for (const btn of knownButtons) {
                    const parent = btn.closest('.bloko-modal, [role="dialog"], div[class*="modal"], div[class*="popup"], div[class*="magritte-modal"]');
                    if (parent) return parent;
                }
                const selectors = ['.bloko-modal', '[role="dialog"]', 'div[class*="bloko-modal"]', 'div[class*="modal-container"]', 'div[class*="popup"]', 'div[class*="Modal"]', 'div[class*="Popup"]', 'div[class*="magritte-modal"]'];
                for (const selector of selectors) {
                    const elements = document.querySelectorAll(selector);
                    for (const el of elements) {
                        const rect = el.getBoundingClientRect();
                        if (rect.height > 50 && rect.width > 50) {
                            const textLower = (el.textContent || "").toLowerCase();
                            if (textLower.includes("отклик на вакансию") || textLower.includes("откликаетесь на вакансию") || textLower.includes("все равно откликнуться") || textLower.includes("добавить сопроводительное") || el.querySelector('[data-qa="relocation-warning-confirm"]') || el.querySelector('[data-qa="vacancy-response-submit-button"]')) {
                                return el;
                            }
                        }
                    }
                }
                if (document.querySelector('[data-qa="relocation-warning-confirm"], [data-qa="vacancy-response-submit-button"]')) return document.body;
                return null;
            }

            function findLetterTextarea(modal) {
                return modal.querySelector('textarea[data-qa*="letter"], textarea[name*="letter"], textarea.bloko-textarea, .vacancy-response-letter-input textarea') || modal.querySelector('textarea');
            }

            const alertModal = (message) => alertUser(message, jobTitle, companyName);

            const checkInterval = setInterval(async () => {
                const elapsed = Date.now() - startTime;
                if (elapsed > MODAL_TIMEOUT) {
                    clearInterval(checkInterval);
                    alertModal(`Превышен таймаут (${MODAL_TIMEOUT/1000}с). Процесс прерван.`);
                    state.skipped++; saveState();
                    resolve(false);
                    return;
                }
                if (elapsed > 30000 && !timeoutWarningShown) {
                    timeoutWarningShown = true;
                    alertModal(`Процесс затянулся (${Math.floor(elapsed/1000)}с). Проверьте страницу!`);
                }

                // hh.ru открыл отдельную страницу отклика (без перезагрузки) — передаем управление ей
                if (isResponsePage()) {
                    clearInterval(checkInterval);
                    resolve('response-page');
                    handleResponsePage();
                    return;
                }

                if (isProcessingTick) return;
                isProcessingTick = true;

                try {
                    attempt++;
                    const modal = findActiveModal();

                    if (modal) {
                        attempt = 0;
                        ticksWithoutModal = 0;
                        const modalTextLower = (modal.textContent || "").toLowerCase();

                        const isRelocationModal = !hasConfirmedRegion && (modalTextLower.includes("откликаетесь на вакансию в другой стране") || modalTextLower.includes("откликаетесь на вакансию в другом регионе") || modalTextLower.includes("все равно откликнуться") || !!modal.querySelector('[data-qa="relocation-warning-confirm"]'));
                        if (isRelocationModal) {
                            if (CONFIG.autoConfirmRegion) {
                                let confirmBtn = modal.querySelector('[data-qa="relocation-warning-confirm"], .bloko-button_primary, button.bloko-button_primary');
                                if (!confirmBtn) {
                                    const buttons = modal.querySelectorAll('button, [class*="button"], .bloko-button, a');
                                    for (const btn of buttons) {
                                        if ((btn.textContent || "").includes("Все равно")) { confirmBtn = btn; break; }
                                    }
                                }
                                if (confirmBtn) {
                                    addLog('info', jobTitle, companyName, '-', ' Авто-подтверждение региона...');
                                    confirmBtn.click();
                                    hasConfirmedRegion = true;
                                    await new Promise(r => setTimeout(r, 1500));
                                }
                            } else {
                                addLog('skipped', jobTitle, companyName, '-', '⚠️ Пропуск: другой регион');
                                const closeBtn = modal.querySelector('[data-qa="modal-close"], [class*="close"], .bloko-modal-close-button');
                                if (closeBtn) closeBtn.click();
                                state.skipped++; saveState();
                                clearInterval(checkInterval);
                                setTimeout(() => resolve(false), 1000);
                                return;
                            }
                            return;
                        }

                        let hasQuestions = !!modal.querySelector('[data-qa="vacancy-response-questions"], .vacancy-response-questions, [class*="questions-wrapper"]');
                        if (!hasQuestions) {
                            const textareas = modal.querySelectorAll('textarea');
                            if (textareas.length > 1) hasQuestions = true;
                            else if (textareas.length === 1) {
                                const ta = textareas[0];
                                const taDataQa = (ta.getAttribute('data-qa') || "").toLowerCase();
                                const taName = (ta.getAttribute('name') || "").toLowerCase();
                                const isLetter = taDataQa.includes('letter') || taName.includes('letter') || ta.className.includes('letter');
                                if (!isLetter && (taDataQa.includes('question') || taName.includes('question') || taDataQa.includes('test') || taName.includes('test'))) hasQuestions = true;
                            }
                        }

                        if (hasQuestions) {
                            if (CONFIG.questionsAction === 'skip') {
                                addLog('skipped', jobTitle, companyName, '-', '⚠️ Пропуск: есть вопросы работодателя');
                                const closeBtn = modal.querySelector('[data-qa="modal-close"], [class*="close"], .bloko-modal-close-button');
                                if (closeBtn) closeBtn.click();
                                state.skipped++; saveState();
                                clearInterval(checkInterval);
                                setTimeout(() => resolve(false), 1000);
                                return;
                            } else {
                                // Заполняем все, что можем, и ждем, пока пользователь проверит и отправит сам
                                clearInterval(checkInterval);
                                if (!hasSelectedResume) logResumeResult(await selectResumeIn(modal), jobTitle, companyName);
                                const letterTextarea = await openAndFillLetter(modal, preparedLetter || fillTemplate(jobTitle, companyName), jobTitle, companyName);
                                const questions = findQuestions(modal, letterTextarea);
                                const answered = await answerQuestionsWithAI(questions, jobTitle, companyName, vacancyDescription);
                                highlightForReview(findSubmitButton(modal), questions[0] && (questions[0].el || questions[0].inputs[0]));
                                alertModal(answered > 0
                                    ? `Вопросы работодателя: ИИ заполнил ${answered} из ${questions.length}. Проверьте ответы и письмо, затем нажмите «Откликнуться».`
                                    : `Вопросы работодателя (${questions.length}): ИИ не ответил — заполните сами и нажмите «Откликнуться».`);
                                const waitStart = Date.now();
                                const modalCheck = setInterval(() => {
                                    if (CONFIG.questionsTimeoutOn && findActiveModal() && Date.now() - waitStart >= CONFIG.questionsTimeoutMin * 60000) {
                                        clearInterval(modalCheck);
                                        const m = findActiveModal();
                                        const closeBtn = m && m.querySelector('[data-qa="modal-close"], [class*="close"], .bloko-modal-close-button');
                                        if (closeBtn) closeBtn.click();
                                        clearAlert();
                                        addLog('skipped', jobTitle, companyName, '-', `⏭️ Пропуск: нет ответа ${CONFIG.questionsTimeoutMin} мин`);
                                        state.skipped++; saveState();
                                        setTimeout(() => resolve(false), 1000);
                                        return;
                                    }
                                    if (!findActiveModal()) {
                                        clearInterval(modalCheck);
                                        clearAlert();
                                        addLog('info', jobTitle, companyName, '-', 'Продолжаю сканирование...');
                                        resolve(true);
                                    }
                                }, 1000);
                                return;
                            }
                        }

                        if (!hasSelectedResume) {
                            resumeResult = await selectResumeIn(modal);
                            logResumeResult(resumeResult, jobTitle, companyName);
                            hasSelectedResume = true;
                            return;
                        }

                        if (!hasClickedCoverLetterButton && CONFIG.coverLetterMode !== 'none') {
                            let coverLetterButton = modal.querySelector('[data-qa="vacancy-response-letter-add"], [data-qa="vacancy-response-letter-toggle"]');
                            if (!coverLetterButton) {
                                const buttons = modal.querySelectorAll('button, a, span[role="button"], div[role="button"]');
                                for (const btn of buttons) {
                                    const txt = (btn.textContent || "").toLowerCase();
                                    if (txt.includes('добавить сопроводительное') || txt.includes('сопроводительное письмо') || txt.includes('cover letter')) {
                                        coverLetterButton = btn; break;
                                    }
                                }
                            }
                            if (coverLetterButton) {
                                addLog('info', jobTitle, companyName, '-', '📝 Нажимаю "Добавить сопроводительное"...');
                                coverLetterButton.click();
                                hasClickedCoverLetterButton = true;
                                await new Promise(r => setTimeout(r, 800));
                                return;
                            } else {
                                hasClickedCoverLetterButton = true;
                                hasToggledLetter = true;
                            }
                        }

                        if (hasClickedCoverLetterButton && !hasToggledLetter) {
                            const textarea = findLetterTextarea(modal);
                            if (textarea) {
                                hasToggledLetter = true;
                                addLog('info', jobTitle, companyName, '-', '✅ Поле письма найдено');
                            } else {
                                return;
                            }
                        }

                        if (hasToggledLetter && !hasWrittenLetter) {
                            let textarea = findLetterTextarea(modal);
                            if (textarea) {
                                const compiledLetter = preparedLetter || fillTemplate(jobTitle, companyName);
                                letterWriteAttempts++;

                                try {
                                    textarea.focus();
                                    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
                                    nativeInputValueSetter.call(textarea, compiledLetter);
                                    textarea.dispatchEvent(new Event('input', { bubbles: true }));
                                    textarea.dispatchEvent(new Event('change', { bubbles: true }));
                                    textarea.blur();
                                    addLog('info', jobTitle, companyName, '-', '✏️ Письмо вставлено');
                                } catch (err) {
                                    textarea.value = compiledLetter;
                                    textarea.dispatchEvent(new Event('input', { bubbles: true }));
                                }
                            } else {
                                addLog('info', jobTitle, companyName, '-', '️ Поле письма не найдено');
                            }
                            hasWrittenLetter = true;
                            return;
                        }

                        if (hasWrittenLetter && !hasSubmitted) {
                            const textarea = findLetterTextarea(modal);
                            if (textarea && textarea.value.length < 10 && letterWriteAttempts < 3) {
                                addLog('info', jobTitle, companyName, '-', '️ Письмо не вставлено, пробую еще раз...');
                                hasWrittenLetter = false;
                                return;
                            }
                            let submitBtn = modal.querySelector('[data-qa="vacancy-response-submit-button"], .bloko-button_primary, .bloko-modal-footer button[class*="primary"]');
                            if (!submitBtn) {
                                for (const btn of modal.querySelectorAll('button, input[type="button"], input[type="submit"]')) {
                                    const txt = btn.textContent || "";
                                    if (txt.includes('Откликнуться') || txt.includes('откликнуться') || txt.includes('Отправить') || txt.includes('Submit') || txt.includes('Apply')) {
                                        submitBtn = btn; break;
                                    }
                                }
                            }
                            if (submitBtn && resumeResult === 'mismatch') {
                                // Не отправляем отклик с чужим резюме — пусть пользователь выберет сам
                                clearInterval(checkInterval);
                                highlightForReview(submitBtn, findResumeTrigger(modal));
                                alertModal(`Не удалось выбрать резюме «${CONFIG.selectedResumeTitle}». Выберите его вручную и нажмите «Откликнуться».`);
                                const waitClose = setInterval(() => {
                                    if (!findActiveModal()) {
                                        clearInterval(waitClose);
                                        clearAlert();
                                        resolve(true);
                                    }
                                }, 1000);
                                return;
                            }
                            if (submitBtn) {
                                addLog('info', jobTitle, companyName, '-', ' Отправляю отклик...');
                                submitBtn.click();
                                hasSubmitted = true;
                                await new Promise(r => setTimeout(r, 1000));
                            } else {
                                addLog('info', jobTitle, companyName, '-', '⚠️ Кнопка отправки не найдена');
                            }
                        }
                    } else {
                        ticksWithoutModal++;
                        // После подтверждения региона форма появляется с задержкой — ждем ~3с, прежде чем считать отклик отправленным
                        if (hasSubmitted || (hasConfirmedRegion && ticksWithoutModal > 6)) {
                            clearInterval(checkInterval);
                            addLog('applied', jobTitle, companyName, '-', '✅ Отклик отправлен!');
                            ensureToday();
                            state.applied++; state.todayApplied++; saveState();
                            resolve(true);
                            return;
                        }
                        if (attempt > 40) {
                            clearInterval(checkInterval);
                            resolve(false);
                        }
                    }
                } catch (err) {
                    console.error("Error in modal processing tick:", err);
                } finally {
                    isProcessingTick = false;
                }
            }, 500);
        });
    }

    // ===================== Страница отклика /applicant/vacancy_response =====================
    // hh.ru иногда вместо всплывающего окна открывает отдельную страницу отклика
    // (обычно когда у работодателя есть вопросы). Здесь мы выбираем резюме,
    // вставляем письмо, пытаемся ответить на вопросы через ИИ и:
    //  - если вопросов нет — отправляем отклик сами;
    //  - если вопросы есть — подаем сигнал и ждем, пока пользователь проверит и нажмет «Откликнуться».

    const PENDING_RESPONSE_KEY = 'autoApplyPendingResponse';   // данные вакансии, переданные со страницы поиска
    const SUBMIT_PENDING_KEY = 'autoApplySubmitPending';        // отклик отправлен, ждем подтверждения на следующей странице
    const PROCESSED_IDS_KEY = 'autoApplyProcessedIds';
    const AWAIT_USER_KEY = 'autoApplyAwaitUser';   // ждем, пока пользователь сам нажмет «Откликнуться»
    const LIST_URL_KEY = 'autoApplyListUrl';       // список вакансий, по которому идет скрипт

    function isSearchPage() {
        return /^\/search\/vacancy/.test(location.pathname);
    }

    function getListUrl() {
        return GM_getValue(LIST_URL_KEY, '') || '';
    }

    // Скрипт откликается только в списке, который задал пользователь. С любой другой страницы
    // (вакансия, «похожие вакансии», результат отклика) — возвращаемся к этому списку.
    function returnToList(url) {
        const target = url || getListUrl();
        if (target && target !== location.href) {
            addLog('info', 'System', 'Engine', '-', '↩️ Возвращаюсь к списку вакансий...');
            setTimeout(() => { if (state.active) location.href = target; }, 2000);
            return;
        }
        addLog('info', 'System', 'Engine', '-', '⚠️ Список вакансий не задан. Откройте поиск hh.ru с нужными фильтрами и нажмите START.');
        state.active = false;
        saveState();
    }

    // Активен, но открыта не страница поиска и не страница отклика
    function handleOtherPageWhileActive() {
        const awaiting = readJsonValue(AWAIT_USER_KEY);
        if (awaiting && Date.now() - awaiting.ts < 60 * 60000) {
            // Мы ждали, пока пользователь отправит отклик, и он ушел со страницы отклика — значит, отправил
            finalizeSubmittedResponse({ ...awaiting, byUser: true });
            return;
        }
        returnToList();
    }

    function isResponsePage() {
        return /\/applicant\/vacancy_response/.test(location.pathname);
    }

    function readJsonValue(key) {
        try { return JSON.parse(GM_getValue(key, 'null')); } catch (e) { return null; }
    }

    function getProcessedIds() {
        return readJsonValue(PROCESSED_IDS_KEY) || [];
    }

    function markVacancyProcessed(vacancyId) {
        if (!vacancyId) return;
        const ids = getProcessedIds().filter(id => id !== vacancyId);
        ids.push(vacancyId);
        GM_setValue(PROCESSED_IDS_KEY, JSON.stringify(ids.slice(-1000)));
    }

    function sleep(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    async function waitFor(fn, timeoutMs, intervalMs = 300) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const result = fn();
            if (result) return result;
            await sleep(intervalMs);
        }
        return null;
    }

    function isOwnUi(el) {
        return !!el.closest('#hh-auto-apply-panel, #hh-settings-modal');
    }

    function isVisible(el) {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    }

    // React-поля не видят присваивания .value — используем нативный сеттер и события
    function setNativeValue(el, value) {
        const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
        el.focus();
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
    }

    function playAlertSound() {
        try {
            const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            for (let i = 0; i < 3; i++) {
                setTimeout(() => {
                    const osc = audioCtx.createOscillator();
                    const gain = audioCtx.createGain();
                    osc.connect(gain); gain.connect(audioCtx.destination);
                    osc.frequency.setValueAtTime(880, audioCtx.currentTime);
                    gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
                    osc.start(); osc.stop(audioCtx.currentTime + 0.2);
                }, i * 300);
            }
        } catch (e) { /* звук недоступен */ }
    }

    function alertUser(message, jobTitle, companyName) {
        addLog('info', jobTitle || 'System', companyName || 'Engine', '-', `⚠️ ${message}`);
        const header = document.getElementById('hh-panel-header');
        if (header) {
            header.style.background = '#dc2626';
            const headerTitle = header.querySelector('strong');
            if (headerTitle) headerTitle.textContent = '⚠️ ТРЕБУЕТСЯ ВНИМАНИЕ!';
        }
        playAlertSound();
        if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('HH Auto-Apply: Требуется внимание', { body: message });
        }
    }

    function clearAlert() {
        const header = document.getElementById('hh-panel-header');
        if (header) {
            header.style.background = '#1f2937';
            const headerTitle = header.querySelector('strong');
            if (headerTitle) headerTitle.textContent = `HH Auto-Apply v${SCRIPT_VERSION}`;
        }
    }

    function normText(t) {
        return (t || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
    }

    // Находит поле выбора резюме (выпадающий список hh.ru)
    // Похожесть названий резюме по словам: hh.ru может слегка менять пунктуацию и регистр
    function titleWords(t) {
        return normText(t).replace(/[^a-zа-я0-9+#]+/gi, ' ').split(' ').filter(w => w.length > 1);
    }

    function resumeMatchScore(text, wanted) {
        const a = titleWords(text), b = titleWords(wanted);
        if (!a.length || !b.length) return 0;
        if (normText(text).includes(normText(wanted))) return 1;
        const setA = new Set(a);
        const common = b.filter(w => setA.has(w)).length;
        // доля слов нужного названия, найденных в тексте, со штрафом за лишние слова
        return (common / b.length) * Math.min(1, (b.length + 3) / a.length);
    }

    function looksLikeResumeTitle(text) {
        const t = normText(text);
        return !!t && RESUME_LIST.some(r => { const n = normText(r); return n && (t.includes(n) || n.includes(t) || resumeMatchScore(t, n) >= 0.75); });
    }

    function nearResumeLabel(el) {
        let node = el;
        for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
            if (/резюме|resume/.test(normText(node.getAttribute && (node.getAttribute('data-qa') || '')) + ' ' + normText(node.textContent).slice(0, 300))) return true;
        }
        return false;
    }

    // Находит поле выбора резюме (выпадающий список hh.ru), не путая его с меню шапки и вопросами
    function findResumeTrigger(container) {
        const candidates = Array.from(container.querySelectorAll(
            '[data-qa="resume-select-container"], [data-qa*="resume"][role="button"], [data-qa*="resume"][aria-haspopup], [role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="true"], .bloko-select'
        )).filter(el => !isOwnUi(el) && isVisible(el) && normText(el.textContent).length < 200 &&
            !el.closest('header, nav, [data-qa*="header"], [data-qa*="navi"]'));
        let best = null, bestScore = 0;
        for (const el of candidates) {
            const score = /resume/i.test(el.getAttribute('data-qa') || '') ? 3 : looksLikeResumeTitle(el.textContent) ? 2 : nearResumeLabel(el) ? 1 : 0;
            if (score > bestScore) { best = el; bestScore = score; }
        }
        return best;
    }

    // Самый «внутренний» видимый элемент, текст которого совпадает с названием резюме.
    // Раньше брался первый попавшийся контейнер, содержащий нужный текст, — часто это была
    // обертка всего списка, и клик в ее центр выбирал случайное резюме.
    function findResumeOption(root, wanted) {
        const nodes = root.querySelectorAll('[role="option"], [role="menuitem"], [role="radio"], [data-qa*="resume"], li, label, [class*="cell"], [class*="item"], [class*="option"]');
        let best = null, bestScore = 0, bestLen = Infinity;
        for (const el of nodes) {
            if (isOwnUi(el) || !isVisible(el)) continue;
            const t = normText(el.textContent);
            if (t.length > wanted.length + 160) continue;
            const score = resumeMatchScore(t, wanted);
            if (score < 0.75) continue;
            if (score > bestScore || (score === bestScore && t.length < bestLen)) { best = el; bestScore = score; bestLen = t.length; }
        }
        return best;
    }

    const isWantedResume = (text, wanted) => resumeMatchScore(text, wanted) >= 0.75;

    // Возвращает 'ok' — нужное резюме выбрано и проверено, 'none' — выбора резюме на форме нет
    // (у пользователя одно резюме), 'mismatch' — выбрать нужное резюме не удалось.
    async function selectResumeIn(container) {
        const wanted = normText(CONFIG.selectedResumeTitle);
        if (!wanted) return 'none';
        try {
            const nativeSelect = Array.from(container.querySelectorAll('select')).find(sel => !isOwnUi(sel) &&
                (/resume/i.test(`${sel.name} ${sel.getAttribute('data-qa') || ''}`) || Array.from(sel.options).some(o => looksLikeResumeTitle(o.textContent) || isWantedResume(o.textContent, wanted))));
            if (nativeSelect) {
                const opt = Array.from(nativeSelect.options).map(o => [o, resumeMatchScore(o.textContent, wanted)]).filter(x => x[1] >= 0.75).sort((x, y) => y[1] - x[1]).map(x => x[0])[0];
                if (!opt) return 'mismatch';
                if (nativeSelect.value !== opt.value) {
                    setNativeValue(nativeSelect, opt.value);
                }
                return 'ok';
            }

            // Резюме списком радиокнопок
            const radios = Array.from(container.querySelectorAll('input[type="radio"]')).filter(r => !isOwnUi(r) &&
                (/resume/i.test(`${r.name} ${r.getAttribute('data-qa') || ''} ${r.closest('[data-qa]') ? r.closest('[data-qa]').getAttribute('data-qa') : ''}`) || looksLikeResumeTitle(optionLabelFor(r))));
            if (radios.length) {
                const labelOf = (r) => r.closest('label') || (r.id && container.querySelector(`label[for="${CSS.escape(r.id)}"]`)) || r.parentElement;
                const radio = radios.map(r => [r, resumeMatchScore(labelOf(r) && labelOf(r).textContent, wanted)])
                    .filter(x => x[1] >= 0.75).sort((x, y) => y[1] - x[1]).map(x => x[0])[0];
                if (!radio) return 'mismatch';
                if (!radio.checked) radio.click();
                await sleep(300);
                return radio.checked ? 'ok' : 'mismatch';
            }

            const trigger = findResumeTrigger(container);
            if (!trigger) {
                // Карточки резюме без выпадающего списка
                const item = findResumeOption(container, wanted);
                if (item && item.matches('[data-qa="resume-select-item"], [data-qa*="resume"]')) { item.click(); return 'ok'; }
                return 'none';
            }
            if (isWantedResume(trigger.textContent, wanted)) return 'ok'; // уже выбрано — ничего не трогаем

            trigger.click();
            await sleep(700);
            const option = findResumeOption(document, wanted);
            if (option && !trigger.contains(option)) {
                const input = option.querySelector('input[type="radio"]');
                (input || option).click();
                await sleep(700);
            } else {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                await sleep(300);
            }
            // Проверяем, что в поле действительно стоит нужное резюме
            const after = findResumeTrigger(container) || trigger;
            return isWantedResume(after.textContent, wanted) ? 'ok' : 'mismatch';
        } catch (err) {
            console.error('Error selecting resume:', err);
            return 'mismatch';
        }
    }

    function logResumeResult(result, title, company) {
        if (result === 'ok') addLog('info', title, company, '-', `📄 Резюме: ${CONFIG.selectedResumeTitle}`);
        else if (result === 'mismatch') addLog('info', title, company, '-', `⚠️ Не удалось выбрать резюме «${CONFIG.selectedResumeTitle}». Проверьте, что название на панели совпадает с названием на hh.ru`);
    }

    function isLetterField(el) {
        const attrs = `${el.getAttribute('data-qa') || ''} ${el.getAttribute('name') || ''} ${el.className || ''}`.toLowerCase();
        return attrs.includes('letter');
    }

    function findSubmitButton(container) {
        const known = container.querySelector('[data-qa="vacancy-response-submit-popup"], [data-qa="vacancy-response-letter-submit"], [data-qa="vacancy-response-submit-button"]');
        if (known && !isOwnUi(known)) return known;
        return Array.from(container.querySelectorAll('button, input[type="submit"]'))
            .find(btn => !isOwnUi(btn) && isVisible(btn) && /^откликнуться$/i.test((btn.textContent || btn.value || '').trim())) || null;
    }

    // Нажимает «Добавить» у сопроводительного письма и вставляет текст
    async function openAndFillLetter(container, letter, jobTitle, companyName) {
        if (!letter) return null;
        let textarea = Array.from(container.querySelectorAll('textarea')).find(ta => !isOwnUi(ta) && isLetterField(ta));
        if (!textarea) {
            const before = new Set(container.querySelectorAll('textarea'));
            let addBtn = container.querySelector('[data-qa="vacancy-response-letter-toggle"], [data-qa="vacancy-response-letter-add"], [data-qa*="letter"][role="button"]');
            if (!addBtn) {
                addBtn = Array.from(container.querySelectorAll('button, a, span[role="button"], div[role="button"]')).find(btn => {
                    if (isOwnUi(btn)) return false;
                    const txt = (btn.textContent || '').trim().toLowerCase();
                    if (txt.includes('добавить сопроводительное')) return true;
                    if (txt !== 'добавить') return false;
                    // «Добавить» именно в блоке сопроводительного письма
                    let node = btn.parentElement;
                    for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
                        if ((node.textContent || '').toLowerCase().includes('сопроводительн')) return true;
                    }
                    return false;
                });
            }
            if (addBtn) {
                addLog('info', jobTitle, companyName, '-', '📝 Нажимаю «Добавить» у сопроводительного письма...');
                addBtn.click();
                textarea = await waitFor(() =>
                    Array.from(container.querySelectorAll('textarea')).find(ta => !isOwnUi(ta) && (isLetterField(ta) || !before.has(ta))), 4000);
            }
        }
        if (!textarea) {
            addLog('info', jobTitle, companyName, '-', '⚠️ Поле сопроводительного письма не найдено');
            return null;
        }
        setNativeValue(textarea, letter);
        addLog('info', jobTitle, companyName, '-', '✏️ Сопроводительное письмо вставлено');
        return textarea;
    }

    const cleanText = (t) => (t || '').replace(/\s+/g, ' ').trim();
    const CONTROL_SELECTOR = 'input:not([type="hidden"]), textarea, select';

    // Текст между предыдущим полем формы и этим полем — это и есть формулировка вопроса,
    // как бы hh.ru ни сверстал форму.
    function precedingText(el, limit = 1200) {
        const parts = [];
        let node = el;
        for (let depth = 0; node && node !== document.body && depth < 12; depth++, node = node.parentElement) {
            for (let sib = node.previousSibling; sib; sib = sib.previousSibling) {
                if (sib.nodeType === Node.TEXT_NODE) { parts.unshift(sib.textContent); continue; }
                if (sib.nodeType !== Node.ELEMENT_NODE || isOwnUi(sib) || /^(SCRIPT|STYLE|SVG)$/i.test(sib.tagName)) continue;
                if (sib.matches(CONTROL_SELECTOR) || sib.querySelector(CONTROL_SELECTOR)) {
                    return cleanText(parts.join(' ')).slice(-limit);
                }
                parts.unshift(sib.textContent || '');
                if (cleanText(parts.join(' ')).length > limit) return cleanText(parts.join(' ')).slice(-limit);
            }
        }
        return cleanText(parts.join(' ')).slice(-limit);
    }

    function questionTextFor(el) {
        // 1. Явная разметка
        const block = el.closest('[data-qa="task-body"], [data-qa*="question"], [data-qa*="task"], fieldset');
        const explicit = block && block.querySelector('[data-qa="task-question"], [data-qa*="question-text"], [data-qa*="task-description"], legend');
        if (explicit && cleanText(explicit.textContent)) return cleanText(explicit.textContent);
        // 2. aria-labelledby / подпись поля (для текстовых полей вопрос часто лежит в <label>)
        const labelledBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
            .map(id => document.getElementById(id)).filter(Boolean).map(n => n.textContent).join(' ');
        if (cleanText(labelledBy).length > 3) return cleanText(labelledBy);
        if (el.type !== 'radio' && el.type !== 'checkbox') {
            const label = (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest('label');
            if (label) {
                const clone = label.cloneNode(true);
                clone.querySelectorAll(CONTROL_SELECTOR).forEach(n => n.remove());
                if (cleanText(clone.textContent).length > 3) return cleanText(clone.textContent);
            }
        }
        // 3. Текст перед полем
        const anchor = (el.type === 'radio' || el.type === 'checkbox') ? (el.closest('label') || el) : el;
        const before = precedingText(anchor);
        if (before.length > 3) return before;
        // 4. aria-label как последний вариант (placeholder обычно «Ваш ответ» — бесполезен)
        return cleanText(el.getAttribute('aria-label'));
    }

    function optionLabelFor(input) {
        const label = input.closest('label') || (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`));
        const text = ((label && label.textContent) || input.getAttribute('aria-label') || input.value || '').replace(/\s+/g, ' ').trim();
        return text;
    }

    // Ищет вопросы работодателя: текстовые поля и группы вариантов ответа
    function findQuestions(container, letterTextarea) {
        const ignored = (el) => isOwnUi(el) || el === letterTextarea || isLetterField(el) || el.disabled ||
            el.type === 'hidden' || el.closest('header, nav, [data-qa*="header"], [data-qa*="search"], [data-qa*="resume"]');
        const questions = [];

        container.querySelectorAll('textarea, input[type="text"], input:not([type])').forEach(el => {
            if (ignored(el) || !isVisible(el)) return;
            questions.push({ type: 'text', el, question: questionTextFor(el) });
        });

        const groups = new Map();
        container.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach(el => {
            if (ignored(el)) return;
            const key = el.name || questionTextFor(el);
            if (!groups.has(key)) groups.set(key, { type: el.type === 'radio' ? 'single' : 'multiple', inputs: [] });
            groups.get(key).inputs.push(el);
        });
        for (const group of groups.values()) {
            // Список резюме — не вопрос работодателя. Иначе ИИ «отвечал» на него и выбирал другое резюме.
            const labels = group.inputs.map(optionLabelFor);
            if (labels.some(looksLikeResumeTitle) || group.inputs.some(r => /resume/i.test(r.name || ''))) continue;
            questions.push({
                type: group.type,
                inputs: group.inputs,
                options: group.inputs.map(optionLabelFor),
                question: questionTextFor(group.inputs[0])
            });
        }
        return questions.filter(q => q.question || q.type !== 'text');
    }

    function callProvider(provider, prompt) {
        if (provider === 'gemini') return generateWithGemini(prompt);
        if (provider === 'claude') return generateWithClaude(prompt);
        if (provider === 'qwen') return generateWithQwen(prompt);
        return Promise.reject(new Error(`Неизвестный провайдер: ${provider}`));
    }

    // Сначала выбранный провайдер, затем остальные, для которых указан ключ
    function providersWithKeys() {
        return [CONFIG.aiProvider, ...Object.keys(AI_PROVIDERS).filter(p => p !== CONFIG.aiProvider)]
            .filter(p => CONFIG[p + 'ApiKey']);
    }

    function explainAiError(provider, message) {
        if (/location is not supported|unsupported_country|not available in your country|region/i.test(message)) {
            return `${AI_PROVIDERS[provider].name} недоступен в вашем регионе. Выберите в настройках другой ИИ (Claude или Qwen) или включите VPN.`;
        }
        return `${AI_PROVIDERS[provider].name}: ${message}`;
    }

    async function callAI(prompt) {
        const providers = providersWithKeys();
        if (!providers.length) throw new Error('Не указан ни один API-ключ ИИ');
        const errors = [];
        for (const provider of providers) {
            try {
                const result = await callProvider(provider, prompt);
                if (result) {
                    if (provider !== CONFIG.aiProvider) addLog('info', 'System', 'AI', '-', `↪️ Ответ получен через запасной ИИ: ${AI_PROVIDERS[provider].name}`);
                    return result;
                }
                errors.push(`${AI_PROVIDERS[provider].name}: пустой ответ`);
            } catch (e) {
                errors.push(explainAiError(provider, e.message));
            }
        }
        throw new Error(errors.join(' | '));
    }

    // Отвечает на вопросы работодателя через ИИ. Возвращает число заполненных вопросов.
    async function answerQuestionsWithAI(questions, jobTitle, companyName, description) {
        if (!questions.length) return 0;
        if (!providersWithKeys().length) {
            addLog('info', jobTitle, companyName, '-', '⚠️ Нет API ключа ИИ — ответьте на вопросы сами');
            return 0;
        }
        questions.forEach((q, i) => addLog('info', jobTitle, companyName, '-', `❓ Вопрос ${i + 1}: ${q.question ? q.question.slice(0, 120) : '(текст не найден — заполните сами)'}${q.options ? ` [варианты: ${q.options.slice(0, 5).join(' / ').slice(0, 120)}]` : ''}`));
        // Без формулировки вопроса ИИ может написать только отговорку — такие поля оставляем вам
        const list = questions.map((q, i) => ({
            id: i + 1,
            type: q.type,
            question: q.question,
            ...(q.options ? { options: q.options } : {})
        })).filter(q => q.question);
        if (!list.length) {
            addLog('info', jobTitle, companyName, '-', '⚠️ Текст вопросов не распознан — заполните ответы сами и нажмите «🩺 Диагностика» на панели, чтобы прислать разработчику разметку формы');
            return 0;
        }
        const prompt = {
            system: 'Вы помогаете опытному соискателю заполнить анкету работодателя на hh.ru. Отвечаете от первого лица, по существу каждого вопроса, опираясь на профиль кандидата, его данные для анкет и описание вакансии. На вопросы об опыте, подходах, инструментах, мотивации и кейсах всегда давайте содержательный ответ: конкретный пример или подход из профиля, связанный с задачами вакансии. Отговорки вроде «готов обсудить на собеседовании» запрещены, кроме случая, когда спрашивают личные данные (зарплата, дата выхода, адрес и т.п.), которых нет ни в профиле, ни в данных для анкет. Не выдумывайте компании, цифры и факты, которых нет в профиле.',
            user: `Вакансия: "${jobTitle}" в компании "${companyName}".

<описание_вакансии>
${(description || 'нет описания').substring(0, 6000)}
</описание_вакансии>

<мой_профиль>
${USER_PROFILE}
</мой_профиль>

<мои_данные_для_анкет>
${CONFIG.questionsInfo || 'не заполнено'}
</мои_данные_для_анкет>

<вопросы>
${JSON.stringify(list, null, 2)}
</вопросы>

Ответьте на каждый вопрос на языке вопроса, по существу именно этого вопроса. Для type "text" — текст ответа (2-5 предложений, с конкретикой из профиля). Для type "single" — индекс одного варианта из options (с 0). Для type "multiple" — массив индексов подходящих вариантов.
Верните ТОЛЬКО JSON без пояснений в формате:
{"answers": [{"id": 1, "text": "..."}, {"id": 2, "choice": 0}, {"id": 3, "choices": [0, 2]}]}`
        };

        addLog('info', jobTitle, companyName, '-', `🤖 Отвечаю на вопросы работодателя (${questions.length}) через ${AI_PROVIDERS[CONFIG.aiProvider].name}...`);
        let parsed;
        for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
            try {
                const raw = await callAI(prompt);
                const json = raw.substring(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
                parsed = JSON.parse(json);
            } catch (e) {
                addLog('info', jobTitle, companyName, '-', `⚠️ ИИ не смог ответить на вопросы (попытка ${attempt}): ${e.message}`);
            }
        }
        if (!parsed) return 0;

        let filled = 0;
        for (const answer of (parsed.answers || [])) {
            const q = questions[answer.id - 1];
            if (!q) continue;
            try {
                if (q.type === 'text' && typeof answer.text === 'string' && answer.text.trim()) {
                    setNativeValue(q.el, answer.text.trim());
                    filled++;
                } else if (q.type === 'single' && Number.isInteger(answer.choice) && q.inputs[answer.choice]) {
                    if (!q.inputs[answer.choice].checked) q.inputs[answer.choice].click();
                    filled++;
                } else if (q.type === 'multiple' && Array.isArray(answer.choices)) {
                    answer.choices.forEach(idx => {
                        const input = q.inputs[idx];
                        if (input && !input.checked) input.click();
                    });
                    filled++;
                }
            } catch (e) { /* поле могло пропасть из DOM */ }
        }
        addLog('info', jobTitle, companyName, '-', `✅ ИИ заполнил ответы: ${filled} из ${questions.length}`);
        return filled;
    }

    function highlightForReview(submitBtn, firstField) {
        if (submitBtn) {
            submitBtn.style.outline = '4px solid #f59e0b';
            submitBtn.style.outlineOffset = '3px';
        }
        const target = firstField || submitBtn;
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    // Отклик засчитываем, когда hh.ru подтвердил отправку (сообщение на странице или переход на другую страницу)
    function finalizeSubmittedResponse(info) {
        GM_setValue(SUBMIT_PENDING_KEY, 'null');
        clearAlert();
        ensureToday();
        state.applied++; state.todayApplied++; saveState();
        GM_setValue(AWAIT_USER_KEY, 'null');
        addLog('applied', info.title, info.company, '-', info.byUser ? '✅ Отклик отправлен (подтвержден вами)' : '✅ Отклик отправлен');
        if (!state.active) return;
        const url = info.returnUrl || getListUrl();
        if (isSearchPage() && (!url || url === location.href)) {
            setTimeout(() => runScannerLifecycle(), 1500);
            return;
        }
        returnToList(url);
    }

    // Текст страницы БЕЗ нашей панели. Раньше учитывался и лог панели: после первой строки
    // «✅ Отклик отправлен» каждая следующая форма считалась отправленной через секунду.
    function pageTextWithoutOwnUi() {
        return Array.from(document.body.children)
            .filter(el => !isOwnUi(el) && el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE')
            .map(el => el.textContent || '').join(' ');
    }

    function pageShowsSuccess() {
        const text = pageTextWithoutOwnUi().toLowerCase();
        return text.includes('отклик отправлен') || text.includes('резюме доставлено') || text.includes('вы откликнулись');
    }

    async function watchSubmitResult(info) {
        GM_setValue(SUBMIT_PENDING_KEY, JSON.stringify({ ...info, ts: Date.now() }));
        const ok = await waitFor(() => pageShowsSuccess() || !isResponsePage() || !findSubmitButton(document), 15000, 500);
        if (ok) {
            finalizeSubmittedResponse(info);
        } else {
            // Остались на форме — скорее всего hh.ru показал ошибку валидации
            GM_setValue(SUBMIT_PENDING_KEY, 'null');
            alertUser('Похоже, отклик не отправился: проверьте ошибки в форме и нажмите «Откликнуться» еще раз.', info.title, info.company);
        }
    }

    // Вызывается при загрузке любой страницы: подтверждает отклик, если отправка увела нас на другую страницу
    function checkSubmitPendingOnLoad() {
        const pending = readJsonValue(SUBMIT_PENDING_KEY);
        if (!pending) return false;
        if (Date.now() - pending.ts > 120000 || (isResponsePage() && !pageShowsSuccess())) {
            GM_setValue(SUBMIT_PENDING_KEY, 'null');
            return false;
        }
        finalizeSubmittedResponse(pending);
        return true;
    }

    let responsePageHandled = false;

    async function handleResponsePage() {
        if (responsePageHandled || !state.active) return;
        responsePageHandled = true;

        const vacancyId = new URLSearchParams(location.search).get('vacancyId');
        const pending = readJsonValue(PENDING_RESPONSE_KEY);
        const fromSearch = pending && pending.vacancyId === vacancyId && Date.now() - pending.ts < 15 * 60000 ? pending : null;
        GM_setValue(PENDING_RESPONSE_KEY, 'null');

        const returnUrl = fromSearch ? fromSearch.returnUrl : (document.referrer && !/vacancy_response/.test(document.referrer) ? document.referrer : '');
        let title = fromSearch ? fromSearch.title : '';
        let company = fromSearch ? fromSearch.company : '';
        markVacancyProcessed(vacancyId);

        addLog('info', title || 'Vacancy', company || '-', '-', '📄 Открыта отдельная страница отклика');

        const submitBtn = await waitFor(() => findSubmitButton(document), 15000);
        if (!submitBtn) {
            alertUser('Страница отклика не распознана: кнопка «Откликнуться» не найдена. Завершите отклик вручную.', title, company);
            return;
        }
        const container = submitBtn.closest('form') || document.querySelector('main') || document.body;
        // Вопросы подгружаются не сразу: ждем, пока число полей формы перестанет меняться
        let lastCount = -1;
        for (let i = 0; i < 10; i++) {
            await sleep(500);
            const count = (document.querySelector('main') || document.body).querySelectorAll(CONTROL_SELECTOR).length;
            if (count === lastCount) break;
            lastCount = count;
        }

        if (!title) {
            const heading = Array.from(document.querySelectorAll('a[href*="/vacancy/"]')).find(a => getVacancyId(a.href) === vacancyId && a.textContent.trim());
            title = heading ? heading.textContent.trim() : 'Vacancy';
            company = company || 'Employer';
        }

        if (isDailyLimitReached()) {
            stopOnDailyLimit();
            return;
        }

        // Блок резюме на hh.ru часто стоит вне формы с вопросами — ищем по всей странице
        const resumeScope = document.querySelector('main') || document.body;
        let resumeResult = await selectResumeIn(resumeScope);
        logResumeResult(resumeResult, title, company);

        // Письмо: берем подготовленное на странице поиска, иначе генерируем сейчас
        let letter = fromSearch && fromSearch.letter;
        let description = fromSearch && fromSearch.description;
        if (!letter) {
            const prepared = await prepareCoverLetter(title, company, `${location.origin}/vacancy/${vacancyId}`);
            letter = prepared.letter;
            description = prepared.description;
        }
        const letterTextarea = await openAndFillLetter(container, letter, title, company);

        const questions = findQuestions(container, letterTextarea);
        const info = { vacancyId, title, company, returnUrl: returnUrl || getListUrl(), byUser: false };
        // React перерисовывает кнопку после вставки письма — берем актуальный элемент
        const currentSubmit = () => findSubmitButton(container.isConnected ? container : document) || findSubmitButton(document) || submitBtn;

        if (!questions.length && resumeResult === 'mismatch') {
            highlightForReview(currentSubmit(), findResumeTrigger(container));
            alertUser(`Не удалось выбрать резюме «${CONFIG.selectedResumeTitle}». Выберите его вручную и нажмите «Откликнуться».`, title, company);
            waitForUserSubmit(info);
            return;
        }

        if (!questions.length) {
            addLog('info', title, company, '-', '✅ Вопросов нет — отправляю отклик');
            await sleep(1000);
            currentSubmit().click();
            await watchSubmitResult(info);
            return;
        }

        if (CONFIG.questionsAction === 'skip') {
            addLog('skipped', title, company, '-', `⚠️ Пропуск: вопросы работодателя (${questions.length})`);
            state.skipped++; saveState();
            returnToList(info.returnUrl);
            return;
        }

        if (!description && providersWithKeys().length) description = await fetchVacancyDescription(`${location.origin}/vacancy/${vacancyId}`);
        const answered = await answerQuestionsWithAI(questions, title, company, description);
        // Страховка: после ответов еще раз проверяем, что выбрано нужное резюме
        if (resumeResult !== 'none') resumeResult = await selectResumeIn(resumeScope);
        highlightForReview(currentSubmit(), questions[0].el || (questions[0].inputs && questions[0].inputs[0]));
        const resumeNote = resumeResult === 'mismatch' ? ` Резюме «${CONFIG.selectedResumeTitle}» выбрать не удалось — выберите вручную.` : '';
        const qNote = answered > 0
            ? `Вопросы работодателя: ИИ заполнил ${answered} из ${questions.length}. Проверьте ответы и письмо, затем нажмите «Откликнуться».`
            : `Вопросы работодателя (${questions.length}): ИИ не ответил — заполните сами и нажмите «Откликнуться».`;
        alertUser(qNote + resumeNote, title, company);
        waitForUserSubmit(info);
    }

    // Пользователь сам нажимает «Откликнуться». Слушаем весь документ, а не одну кнопку:
    // React часто перерисовывает кнопку, и обработчик на старом элементе молчал — скрипт
    // не понимал, что отклик отправлен, и не возвращался к списку.
    function waitForUserSubmit(info) {
        const userInfo = { ...info, byUser: true };
        GM_setValue(AWAIT_USER_KEY, JSON.stringify({ ...userInfo, ts: Date.now() }));
        let watching = false;
        let done = false;
        const start = async () => {
            if (watching || done) return;
            watching = true;
            await watchSubmitResult(userInfo);
            if (!isResponsePage() || pageShowsSuccess() || !findSubmitButton(document)) done = true;
            watching = false;
        };
        document.addEventListener('click', (e) => {
            const btn = e.target.closest && e.target.closest('button, input[type="submit"], a, [role="button"]');
            if (!btn || isOwnUi(btn)) return;
            if (/откликнуться/i.test((btn.textContent || btn.value || '').trim())) start();
        }, true);
        document.addEventListener('submit', (e) => { if (!isOwnUi(e.target)) start(); }, true);
        // Переход без перезагрузки или сообщение об успехе — даже если клик не поймали
        const startedAt = Date.now();
        let reminders = 0;
        const timer = setInterval(() => {
            if (done) { clearInterval(timer); return; }
            if (watching) return;
            if (!isResponsePage() || (pageShowsSuccess() && !findSubmitButton(document))) {
                clearInterval(timer);
                done = true;
                finalizeSubmittedResponse(userInfo);
                return;
            }
            const waitedMin = (Date.now() - startedAt) / 60000;
            if (CONFIG.questionsTimeoutOn && waitedMin >= CONFIG.questionsTimeoutMin) {
                clearInterval(timer);
                done = true;
                skipAwaitedResponse(userInfo, `⏭️ Пропуск: нет ответа ${CONFIG.questionsTimeoutMin} мин`);
                return;
            }
            // Напоминаем звуком раз в 2 минуты (не больше 5 раз), пока ждем
            if (waitedMin >= (reminders + 1) * 2 && reminders < 5) {
                reminders++;
                playAlertSound();
            }
        }, 1000);
    }

    function skipAwaitedResponse(info, reason) {
        GM_setValue(AWAIT_USER_KEY, 'null');
        clearAlert();
        addLog('skipped', info.title, info.company, '-', reason);
        state.skipped++; saveState();
        if (state.active) returnToList(info.returnUrl);
    }

    // Снимок страницы отклика для разработчика: что видит скрипт и упрощенная разметка формы.
    // Скрипты, стили, картинки и значения полей не сохраняются.
    function exportDiagnostics() {
        const root = document.querySelector('main') || document.body;
        const lines = [];
        lines.push(`HH Auto-Apply v${SCRIPT_VERSION} — диагностика`, `URL: ${location.pathname}${location.search}`, `Дата: ${new Date().toISOString()}`);
        lines.push(`Резюме на панели: ${CONFIG.selectedResumeTitle}`, `Список резюме: ${RESUME_LIST.join(' | ')}`, '');
        try {
            const trigger = findResumeTrigger(root);
            lines.push(`Поле выбора резюме: ${trigger ? `<${trigger.tagName.toLowerCase()} data-qa="${trigger.getAttribute('data-qa') || ''}" role="${trigger.getAttribute('role') || ''}"> «${cleanText(trigger.textContent).slice(0, 150)}»` : 'не найдено'}`);
            const radios = Array.from(root.querySelectorAll('input[type="radio"]')).filter(r => !isOwnUi(r));
            lines.push(`Радиокнопки (${radios.length}):`);
            radios.slice(0, 40).forEach(r => lines.push(`  name="${r.name}" checked=${r.checked} «${optionLabelFor(r).slice(0, 120)}» score=${resumeMatchScore(optionLabelFor(r), CONFIG.selectedResumeTitle).toFixed(2)}`));
            const submit = findSubmitButton(document);
            const form = (submit && submit.closest('form')) || root;
            const questions = findQuestions(form, null);
            lines.push('', `Найдено вопросов: ${questions.length}`);
            questions.forEach((q, i) => lines.push(`  ${i + 1}. [${q.type}] ${q.question || '(текст не найден)'}${q.options ? `\n     варианты: ${q.options.join(' / ')}` : ''}`));
        } catch (e) {
            lines.push(`Ошибка анализа: ${e.message}`);
        }
        const clone = root.cloneNode(true);
        clone.querySelectorAll('#hh-auto-apply-panel, #hh-settings-modal, script, style, svg, img, picture, video, iframe, noscript').forEach(n => n.remove());
        clone.querySelectorAll('*').forEach(n => {
            for (const attr of Array.from(n.attributes)) {
                const keep = /^(data-qa|role|name|type|id|for|aria-[a-z-]+|checked|selected|disabled|href|placeholder)$/.test(attr.name);
                if (!keep) n.removeAttribute(attr.name);
            }
            if (n.tagName === 'TEXTAREA') n.textContent = '';
            if (n.tagName === 'INPUT' && n.type !== 'radio' && n.type !== 'checkbox') n.removeAttribute('value');
        });
        let html = clone.innerHTML.replace(/\s{2,}/g, ' ').replace(/></g, '>\n<');
        if (html.length > 150000) html = html.slice(0, 150000) + '\n... (обрезано)';
        lines.push('', '==== Разметка страницы (упрощенная) ====', html);
        const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `hh_diagnostics_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;
        document.body.appendChild(link);
        link.click();
        setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
        addLog('info', 'System', 'Diag', '-', '🩺 Файл диагностики сохранен в «Загрузки». Пришлите его разработчику.');
    }

    function exportLogsToCSV() {
        if (state.logs.length === 0) { alert('Нет логов для экспорта!'); return; }
        let csvContent = "data:text/csv;charset=utf-8,Timestamp,Status,Vacancy Title,Company,Salary,Details/Reason\n";
        state.logs.forEach(log => {
            const row = [log.timestamp, log.status, `"${log.title.replace(/"/g, '""')}"`, `"${log.company.replace(/"/g, '""')}"`, `"${log.salary.replace(/"/g, '""')}"`, `"${(log.reason || '').replace(/"/g, '""')}"`].join(",");
            csvContent += row + "\n";
        });
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `hh_auto_apply_report_${new Date().toISOString().slice(0, 10)}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }

    if ("Notification" in window && Notification.permission === "default") {
        Notification.requestPermission();
    }

    setTimeout(() => {
        initUI();
        // Отклик был отправлен и hh.ru перевел нас на другую страницу — засчитываем и возвращаемся к поиску
        if (checkSubmitPendingOnLoad()) return;
        // Состояние «активен» сохраняется между страницами — продолжаем работу после перехода/перезагрузки
        if (state.active) {
            if (isResponsePage()) {
                handleResponsePage();
                return;
            }
            if (!isSearchPage()) {
                handleOtherPageWhileActive();
                return;
            }
            addLog('info', 'System', 'Engine', '-', 'Продолжаю автоотклик на новой странице...');
            runScannerLifecycle();
        }
    }, 1500);
})();
