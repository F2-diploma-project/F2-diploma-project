# Changelog

All notable changes to this project, newest first. Entries are grouped by UTC date.

## 2027-01-02

### Рівний відступ зверху у вікнах підтвердження — 12:08 UTC

**Summary:** У вікнах підтвердження відступ зверху тепер такий самий, як з боків і знизу.
**Details:** Вікна «Видалити чернетку?», «Категорію не можна видалити» та інші вікна підтвердження мали зверху подвійний відступ (48 замість 24): бібліотека вікон додавала свій відступ до нашого. Тепер з усіх боків 24, як у Figma; проміжки всередині вікна (16, 8, 16 + 8) звірено з компонентом «Діалог підтвердження». Світла й темна теми.

### Категорії меню й видалення позицій і чернеток — 11:12 UTC

**Summary:** Адміністратор може створювати, перейменовувати й видаляти категорії меню, видаляти позиції, додані вручну, а також видаляти чернетки лотів.
**Details:** Новий розділ «Категорії меню» (вхід з «Меню»): список із кількістю позицій, нова категорія, перейменування, видалення порожньої; для непорожньої — пояснення. «Видалити позицію» — лише для позицій, доданих вручну; для позицій з каси — банер. «Видалити чернетку» на екрані чернетки лота. Кожне видалення — через діалог-підтвердження й сповіщення. Мітка ролі в профілі — компонент «Мітка». Світла й темна теми.

### Оновлена дизайн-система з Figma в застосунку — 10:25 UTC

**Summary:** Поля, банери, нижня навігація й дрібний текст у застосунку тепер такі самі, як в оновленій дизайн-системі у Figma.
**Details:** Поле вводу — з підписом над полем і рамкою 48; інформаційний банер — біла картка без обведення; нижня навігація — тональна доріжка з білою плашкою на активному пункті; плашки під іконками заокруглені на 12; затемнення під вікнами — чорне 32 %. Текст, який треба прочитати, щоб діяти, — 14 замість 12. Кольори й розміри тепер вивантажуються з Figma скриптом. Світла й темна теми.

### Оновлення бібліотеки ws через вразливість — 09:50 UTC

**Summary:** Оновлено одну службову бібліотеку, у якій знайшли серйозну вразливість; перевірки безпеки знову проходять.
**Details:** npm audit почав позначати бібліотеку ws (непряма залежність сервера й застосунку) як «high» через дві вразливості DoS. Оновлено лише файли блокування версій у сервері й застосунку (npm audit fix, без нових залежностей і без зміни package.json). Тести застосунку (964), typecheck і build сервера зелені.

### Видалення чернетки лота на сервері — 09:24 UTC

**Summary:** Касир чи адміністратор тепер може видалити чернетку лота; опублікований лот видалити не можна.
**Details:** Новий запит на сервері видаляє лише чернетку свого закладу — разом зі складом набору, позиціями сюрпризу, історією і власним фото. Опублікований, знятий чи проданий лот лишається для замовлень, чеків і аналітики — сервер відмовляє з поясненням. Чернетка зі Snap & Sell зникає, а розпізнавання лишається в історії. Покупець нічого не помічає. Екрани застосунку — окремо, після погодження макетів.
**Technical details:** One new role-gated staff API endpoint (delete a draft lot), documented in the OpenAPI contract with a new conflict code. One small database migration: recognition items now lose their lot link instead of blocking the delete. B2C contract and app screens unchanged.

## 2026-12-30

### Фото й звичайна ціна лота, доданого вручну — 19:51 UTC

**Summary:** Лот, доданий вручну, тепер зберігає своє фото і звичайну ціну, тож покупець бачить і фото, і знижку.
**Details:** Сервер приймає звичайну ціну для будь-якого лота поза меню (вона ж — основа знижки до закриття) і власне фото для такого лота. Застосунок надсилає обидва після створення лота; якщо сервер фото не прийняв, лот лишається, а людина бачить пояснення. Фото лота й сюрпризу застосунок перевіряє за тією ж межею 5 МБ, що й сервер. B2C-модуль отримує нове необовʼязкове поле зі звичайною ціною (до узгодження з Темою 1). Нова колонка в базі — через міграцію.

### Відступи, стилі тексту й кнопки за правилами дизайну — 19:43 UTC

**Summary:** Екрани застосунку тепер однаково відступають, однаково підписують і однаково реагують на натискання — як записано в правилах дизайну.
**Details:** Головна кнопка внизу стоїть на 24 від низу на всіх екранах. Банер відступає 16 від наступного блоку, групи у формах — 24, заголовок групи — 12 від поля. Ліхтарик на камерах — кругла кнопка з плашкою. Мініатюри замовлень — 56 із заокругленням 14. Другорядні підписи й «× N» — однаковим стилем. На фіскальному екрані — один банер. Натискання й стрілки списків — однакові скрізь.

### Текст у кнопках, полях і меню переноситься замість «…» — 11:09 UTC

**Summary:** Довгі підписи кнопок, полів і пунктів меню більше не обрізаються трьома крапками — вони переносяться на наступний рядок.
**Details:** Кнопки стали власним компонентом дизайн-системи з тим самим виглядом: підпис переноситься, кнопка стає вищою. Дві кнопки поруч стають одна під одною, якщо підпис не вміщується. Підпис поля, що не вміщується в рядок, стоїть над полем. Пункти меню (категорія, часовий пояс) теж переносять назву. Нова перевірка ловить обрізання і в компонентах бібліотеки.

### Фото й звичайна ціна лота, доданого вручну — 10:26 UTC

### Виправлення за підсумками перевірки проєкту — 10:01 UTC

**Summary:** Повтор після помилки більше не створює зайвих лотів і не губить зміни, імпорт з каси не зависає, а збої, які раніше зникали мовчки, тепер видно.
**Details:** Ручний лот і майстер сюрпризу після невдалої публікації оновлюють уже створений лот. Завислий імпорт Poster закривається через 15 хв, імпорт меню після відключення каси пропускається. Ліміт фото Snap & Sell рахується атомарно, фото не губиться при збої черги. Чек Checkbox «в обробці» не надсилається вдруге. Картка нового закладу повідомляє, що фото не збереглося. Темна тема, банери й сповіщення — доступніші.

### Повна перевірка всього проєкту — 09:37 UTC

**Summary:** Увесь проєкт пройшов перевірку якості: тести, збірку, сценарії для всіх ролей, огляд коду, безпеки й інтерфейсу; знахідки зібрано у звіт для рішень.
**Details:** Сервер: 1322 тести, застосунок: 912 тестів, Maestro 9/9 для чотирьох ролей, покриття вище порогів, lint, typecheck і збірка без помилок. Критичних проблем безпеки немає. Видалено невикористаний екран-заглушку. Знайдені помилки в ручному лоті, майстрі сюрпризу й імпорті з каси та відхилення від дизайн-правил описано у звіті з варіантами рішень; поведінка застосунку не змінилася.

### Одна іконка для вимкнення людини й однакові заголовки розділів — 08:59 UTC

**Summary:** Вікно вимкнення касира й позначка «Вимкнений» мають ту саму іконку «людина з рискою», що й інші такі вікна; заголовки розділів на екранах мережі стали як у решті застосунку.
**Details:** У діалозі «Вимкнути обліковий запис?» і в позначці «Вимкнений» на картці касира замість значка заборони тепер person_off. «Точки», «Власники» (мережа в оператора) і «Порівняння точок» (мережа власника) набрані стилем заголовка розділу. Поведінка й дані не змінилися.

### «Не продано» замість «Списання» в експорті для бухгалтера — 07:45 UTC

**Summary:** У файлі для бухгалтера залишок, який ніхто не купив, тепер підписаний «Не продано» — так само, як у застосунку.
**Details:** Змінено лише підпис у колонці «Тип» експорту закладу й спільного експорту мережі (і в тестових даних застосунку). Колонки, суми й дані не змінилися; контракт із застосунком покупців не зачеплений.

### Оператор вимикає й вмикає адміністраторів закладу — 07:11 UTC

**Summary:** Оператор платформи тепер може вимкнути адміністратора закладу й знову його увімкнути; заклад ніколи не лишається без активного адміністратора.
**Details:** На картці закладу в оператора біля адміністратора є «Вимкнути» (з підтвердженням) і «Увімкнути» для вимкненого. Вимкнений одразу втрачає доступ: усі його сесії закриваються. Останнього активного адміністратора вимкнути не можна — кнопки немає, а сервер відповідає поясненням. Пароль вимкненому не скидають.

### Замовлення бачить лише свій партнер, адміністратор вимикає лише касирів — 00:21 UTC

**Summary:** Замовлення й QR-код може відкрити лише той застосунок-партнер, що його створив; адміністратор закладу більше не може вимкнути іншого адміністратора чи себе.
**Details:** Кожне замовлення тепер памʼятає ключ партнера, яким його підтверджено; інший ключ отримує «не знайдено», ніби замовлення немає. Старі замовлення отримали єдиний ключ, що існував; якщо ключів було кілька, старе замовлення не відкриває ніхто. Вмикати, вимикати й знеособлювати адміністраторів може лише оператор платформи; у застосунку в «Персоналі» адміністраторів і так не видно.

## 2026-12-29

### Навантажувальний тест ліміту запитів персоналу — 21:51 UTC

**Summary:** Перевірили під навантаженням, що кожен працівник може зробити не більше 100 запитів за хвилину, а сервер при цьому працює швидко й без збоїв.
**Details:** Сценарій k6: 25 касирів одночасно надсилають по 130 запитів (3250 за пів секунди) — пройшло рівно 2500, решта 750 отримали «забагато запитів» із часом очікування, помилок сервера 0. Потім 3 хвилини кожен касир робить 90 запитів за хвилину: жодного обмеження, 95 % відповідей швидше за 8 мс. Памʼять сервера до 225 МБ.

### Перевірка безпеки всього застосунку — 21:36 UTC

**Summary:** Перевірили безпеку всієї системи й закрили знайдені слабкі місця; серйозних проблем не знайдено.
**Details:** Вимкнений чи знеособлений працівник або оператор більше не працює зі старим входом до 15 хвилин — доступ зникає одразу. Ліміт невдалих кодів видачі тепер не обійти одночасними запитами. Без звʼязку невдалі скани QR теж рахуються в ліміт. Вхід персоналу й фото лотів мають окремі ліміти на адресу. Локальні Postgres і Redis доступні лише з цього компʼютера.

### Автоматичні сценарії для всіх ролей — 21:19 UTC

**Summary:** Застосунок тепер сам «проклікує» головні дії касира, адміністратора, оператора платформи й власника мережі.
**Details:** Дев'ять сценаріїв Maestro замість двох: касир — Snap & Sell з тестовим фото, публікація чернетки, видача за кодом, вихід; адміністратор — нова позиція меню, новий касир, аналітика й експорт, каса Poster, фіскальні чеки, знижка до закриття; оператор — заклади й нова мережа; власник — зведений журнал і перемикання точок. Двічі поспіль 9/9. У README — що Maestro перевірити не може (зокрема видачу без звʼязку).

### Робота без інтернету — 19:50 UTC

**Summary:** Без звʼязку касир бачить останні лоти, замовлення й меню та може видати замовлення за кодом; видача відправиться сама, щойно звʼязок повернеться.
**Details:** Вгорі банер «Немає звʼязку · дані від 14:05». Код чи QR перевіряється на телефоні за коротким відбитком, видача стає в чергу й зникає з «Очікують видачі». Зі звʼязком: «Відправляємо…» → «Усе відправлено»; повтор зараховується один раз. Відмови сервера (видав інший, повернено, минуло вікно) — у блоці «Потребують уваги». Вийти з невідправленими видачами не можна. Сервер: ключ дії, час видачі, ліміт 30 хибних кодів на годину на заклад.

### Єдиний словник термінів у текстах і Figma — 17:41 UTC

**Summary:** Одна дія тепер скрізь називається одним словом, а макети у Figma збігаються із застосунком.
**Details:** Тексти застосунку приведено до затвердженого словника: «Опубліковано» замість «Виставлено», «Не продано» замість «списання», «Очікує видачі», одна помилка звʼязку, зрозуміла помилка входу, час «19:00–21:00», «Додати касира», «Готово», «Кабінет Poster». У Figma: імена в називному відмінку, поле «Логін», ціни з копійками, апостроф «ʼ», стилі тексту за ролями. Інтервал body/large — 16/22.

### Стабільний тест імпорту меню з каси — 15:17 UTC

**Summary:** Автоматична перевірка імпорту меню з каси Poster більше не падає випадково.
**Details:** Тест іноді падав у CI на змінах, які бекенд не зачіпали. Причина: задача імпорту, яку залишав попередній тест, дісталася фоновому обробнику саме тоді, коли тест очищав базу, і Postgres бачив взаємне блокування. Тепер обробник стартує на порожній черзі й чистій базі. 30 запусків поспіль пройшли без падінь.

### Єдині стилі тексту й щільніші інтервали — 14:58 UTC

**Summary:** Однакові за змістом тексти тепер мають однаковий вигляд на всіх екранах, а рядки тексту стали трохи щільнішими, як у макетах Figma.
**Details:** Текстові стилі вивантажено з Figma: title/large 22/26, title/small і label/large 14/18, body/large 16/20, міжлітерний інтервал 0. Назви в рядках і картках — title/medium, другорядний текст — body/small, ціна позиції меню — title/large, заголовки розділів — title/small, тексти завантаження — body/medium. Показники «Профілю» — «Картки показника», рядки «Тема» — рядок налаштувань, помилки камери — банер, порожні рядки — біла картка.

### Текст переноситься замість трьох крапок — 14:51 UTC

**Summary:** Довгі назви страв, закладів, імена касирів і ключів тепер показуються повністю, у кілька рядків, а не обрізаються трьома крапками.
**Details:** Обрізання прибрано з нижньої навігації, карток лотів і меню, персоналу, закладів, ключів API, замовлень, профілю, вкладок, показників аналітики й таблиці вивантаження. Довга назва закладу в профілі переходить під мітку ролі. На графіку за 30 днів з великим системним шрифтом — менше дат, але повністю. Автотест не пропускає нове обрізання в код.

### Мережа закладів для власника кількох точок — 14:49 UTC

**Summary:** Власник кількох закладів однієї мережі тепер бачить усі свої точки разом, перемикається між ними й отримує спільні цифри та звіти.
**Details:** Оператор платформи створює мережу, додає до неї заклади й власників, виводить точку з мережі. Власник бачить зведені продаж і порятунок товарів за 7 чи 30 днів, порівняння точок, спільний журнал продажів з фільтром за точкою, один файл для бухгалтера з колонкою «Точка», копіює «Знижку до закриття» з однієї точки на всі. У точці він працює як адміністратор. Чужі мережі закрито, це перевіряють тести.
**Technical details:** Нова роль «власник мережі», одна міграція БД (таблиця мереж, мережа в закладі й користувачі, вибрана точка у вході). Нові маршрути API для оператора й власника та перемикання точки; опис API оновлено. У застосунку — вкладки власника «Мережа · Точки · Профіль» і вкладка «Мережі» в оператора. Контракт з Катериною не змінено.

### Відкриття активного лота — 14:45 UTC

**Summary:** Опублікований лот тепер відкривається: видно ціну, залишок, час видачі й наступну знижку, можна виправити їх і ввімкнути «Знижувати до закриття».
**Details:** Натискання на активний лот у списку «Лоти» відкриває той самий екран, що й чернетка: заголовок «Лот», поля «Залишок», «Забрати до», «Ціна, ₴», перемикач «Знижувати до закриття» з рядком про наступну ціну й кнопка «Зберегти». Після збереження застосунок повертає на вкладку «Активні». Нових компонентів немає; тексти погодила Марія.

### Фото й стара ціна лотів із меню — 09:33 UTC

**Summary:** Лот, зроблений зі страви меню, тепер показує закреслену звичайну ціну й фото страви і в роботі зі справжнім сервером.
**Details:** Сервер віддає персоналу звичайну ціну лота (ціна страви в меню, для набору — його повна ціна) і фото страви; у стрічці для покупців поле фото лота тепер заповнюється фото страви (нових полів у договорі з Темою 1 немає). Лоти поза меню — як раніше. Фото з'явиться, коли в страви на сервері буде фото: завантаження фото меню ще не зроблене.

### Чесна ціна чернеток і зрозуміліші картки лотів — 09:22 UTC

**Summary:** Чернетку з фото більше не можна опублікувати дорожче за звичайну ціну, а картки лотів показують час видачі й підказки-мітки.
**Details:** За експертною UX-оцінкою (П1, П9, П12, П15, П16, П20, П23): перевірка «Нова ціна має бути нижчою за звичайну» тепер і для чернеток із фото; «Лишився останній» — мітка поруч із часом видачі; мітки «Перевірте ціну» й «Така чернетка вже є»; «Скасувати» тримається 10 с; «Опубліковано 2 з 4. Спробуйте ще раз для решти.»; ціни скрізь у форматі «47,50 ₴».

### Зрозуміліший екран «Знайдено на фото» — 09:09 UTC

**Summary:** Касир бачить, що на фото знайшовся набір чи сюрприз, а кнопка «Додати до чернеток» пояснює, чого бракує.
**Details:** За експертною UX-оцінкою (П2, П4, П8): «Додати до чернеток» більше не сіра — без ціни під полем з’являється «Вкажіть ціну»; вкладки пропозицій мають лічильник («Набір 1», «Сюрприз 1»); кнопка внизу називається «Готово» замість «Зберегти». Виправлено й читання розміру фото вітрини у веб-версії.

### Навігація, великий шрифт і вихід із підтвердженням — 08:58 UTC

**Summary:** Нижня навігація адміністратора більше не виходить за краї екрана, підписи не обрізаються, а вихід із застосунку треба підтвердити.
**Details:** За експертною UX-оцінкою (П3, П17, П21, П22, Д1, Д2): навігація не ширша за екран мінус 12 з боків (351 на iPhone 375), тож список закінчується над нею й кнопкою камери; підписи навігації, вкладок і карток — до двох рядків; «Вийти» питає «Вийти з облікового запису?»; клітинки коду замовлення мають контрастну рамку; зона натискання вкладок — 48. Figma оновлено.

### Фіскальні чеки через Checkbox і повернення замовлень — 08:57 UTC

**Summary:** Після кожної оплати система сама видає фіскальний чек через касу Checkbox закладу; адміністратор може оформити повернення.
**Details:** Адміністратор підключає касу Checkbox у «Налаштування» → «Фіскальні чеки» (ключ ліцензії й PIN-код касира зберігаються зашифрованими). Стан чека видно в журналі продажів і деталях замовлення: «Відкрити чек», «Спробувати ще раз». «Оформити повернення» видає чек повернення, повернене замовлення не можна видати й не рахується у виручку. Модуль вимикається змінною середовища або перемикачем закладу.
**Technical details:** Новий незалежний модуль фіскалізації з фоновим обробником черги, повторами й захистом від подвійних чеків; нові операції API підключення каси, повтору чека й повернення (лише адміністратор); у B2C-відповідь QR додано стан чека й статус «повернено» (до узгодження). Є міграція БД (таблиці кас і чеків, новий стан замовлення). Без нових залежностей; у тестах і CI — фейковий провайдер.

### Звіти й аналітика без плутанини — 08:53 UTC

**Summary:** Звіт за зміну тепер сходиться, графік за 30 днів має читабельні дати, а експорт можна зробити за вчора.
**Details:** За експертною UX-оцінкою (П5, П6, П11, П25, П28): у звіті за зміну показано, скільки замовлень ще чекає видачі, і всюди одне слово «Не продано» замість «Списано»; підписи графіка — кожен 7-й день повністю («22 груд.»); у заголовку графіка «тис. ₴»; в експорті — період «Вчора», дати «22 груд.» і затінення справа, що таблиця гортається; у звіті й експорті лише стрілка «Назад». Сервер не змінено.

### Зрозуміліші форми входу, персоналу й сюрпризу — 08:47 UTC

**Summary:** Форми тепер пояснюють, чого бракує, замість сірої кнопки; додано кнопку «Згенерувати пароль» і пояснення, що таке сюрприз.
**Details:** За експертною UX-оцінкою (П10, П13, П14, П18, П24, П26, П29): «Увійти» й «Далі» в сюрпризі завжди активні й показують помилки під полями; під заголовком сюрпризу — що бачить покупець; підказки пояснюють, що вартість можна змінити, а ціну округлено до гривні; на картці касира — шеврон; «Згенерувати пароль» (expo-crypto); «Роль визначиться автоматично.»; один апостроф ʼ.

### Закрито вразливість у службовій бібліотеці Expo — 08:12 UTC

**Summary:** Оновлено службову бібліотеку, через яку автоматична перевірка безпеки зупиняла збірку застосунку.
**Details:** Перевірка `npm audit` знайшла нову вразливість високого рівня в `node-forge` 1.4.5, яку тягне інструмент розробки Expo (не сам застосунок на телефоні). Версію закріплено на 1.5 і новіше (встановлено 1.6.0) — так само, як раніше закріплювали `css-select` і `domutils`. Нових бібліотек не додано; тести застосунку зелені, підпис оновлень Expo працює.

### Мітка «Немає в меню» у Snap & Sell — 08:05 UTC

**Summary:** Касир одразу бачить, чому позицію з фото треба перевірити: страви немає в меню чи система не впевнена.
**Details:** Раніше страва, яку система впізнала впевнено, але якої немає в меню, мала мітку «Не впевнені · 85 %», хоча від касира потрібна лише ціна. Тепер така позиція має мітку «Немає в меню» з підказкою «Перевірте назву й вкажіть ціну». Невпевнені позиції лишаються «Не впевнені · N %»; якщо їх ще й немає в меню, підказка просить вказати ціну. Оновлено довідку.

## 2026-12-28

### Знижка, що росте до закриття — 20:41 UTC

**Summary:** Заклад може задати вечірній розклад знижки, і ціни лотів самі знижуються ближче до закриття.
**Details:** Адміністратор у «Профілі» задає до трьох кроків, напр. о 20:00 −30 %, о 21:00 −50 % від ціни меню. Щохвилини сервер перевіряє місцевий час закладу й знижує ціну активних лотів, але не нижче собівартості з націнкою й ніколи не підвищує. Лот-сюрприз не змінюється, для окремого лота знижку можна вимкнути. Покупці в застосунку Теми 1 отримують нову ціну, а також наступну ціну й час. Уже оплачені замовлення не змінюються.
**Technical details:** Нова таблиця розкладу й три поля лота (міграція БД). Два нові адмін-запити налаштувань; у лот персоналу й стрічку лотів B2C додано поля поточного кроку й наступної ціни (контракт — до узгодження). Нове щохвилинне фонове завдання у Worker. Новий екран застосунку й перемикач на екрані лота. Потрібне розгортання з міграцією.

### Перевірка Snap & Sell зі справжнім Gemini — 20:10 UTC

**Summary:** Розпізнавання вітрини перевірено на звичайних, крайових і помилкових фото; одна страва тепер дає одну чернетку, а невідомі страви названо українською.
**Details:** 30 живих запитів до Gemini в межах безкоштовного плану, збої Redis, MinIO і Worker. Однакові рядки однієї страви меню зливаються в одну чернетку з сумарною кількістю; Gemini просимо називати страви поза меню українською. Веб-версія тепер справді надсилає тестове фото. Текст ліміту став повним реченням. Додано автотести на порожній файл, HEIC, WEBP, неправильний ключ і мале фото.
**Technical details:** Змінено логіку Worker розпізнавання (злиття позицій до запису чернеток) і текст запиту до моделі; API, схема БД і розгортання без змін.

### Застосунок і сервер віддають однакові дані — 19:55 UTC

**Summary:** Перевірено, що в режимі сервера застосунок показує те саме, що в тестовому режимі; знайдені розбіжності виправлено.
**Details:** Автотести звіряють тестові дані застосунку з описом API ще й для аналітики, CSV, цін, каси й сюрпризу. Новий ручний прогін проганяє всі виклики застосунку проти запущеного сервера. Виправлено: вхід у веб-перегляді в режимі сервера; тестові лоти й CSV тепер такі, як на сервері. Звіт — _specs/plans/app-backend-parity.md.

### Імітація B2B API для B2C — 19:46 UTC

**Summary:** Катерина може розробляти B2C-застосунок без нашого сервера: є імітація B2B API, що відповідає точно за контрактом.
**Details:** Додано маленький сервер-імітацію (mock) усіх п'яти викликів контракту B2B ↔ B2C, разом із полями лота-сюрпризу й «Знижки до закриття» (відсоток знижки, наступна ціна та її час). Запуск однією командою (Node.js або Docker), тестовий ключ, правдоподібні київські заклади й лоти, усі помилкові відповіді контракту відтворюються. Автоматичний тест звіряє кожну відповідь зі схемою контракту й запускається в GitHub. Інструкція — contracts/mock/README.md.

### Безпечніша помилка підключення Poster — 19:46 UTC

**Summary:** Якщо акаунт чи ключ Poster неправильні, застосунок показує одне загальне повідомлення й не підказує, яке саме поле хибне.
**Details:** Дві різні помилки («ключ не прийнято» і «ключ від іншого акаунта») замінено одним банером над формою: «Акаунт або ключ інтеграції неправильні. Перевірте обидва поля й спробуйте ще раз.» Так застосунок не розкриває, що ключ справжній, але чужий. Сервер і далі розрізняє причини для журналу. Повідомлення «акаунт уже підключено до іншого закладу» лишилося без змін.

## 2026-12-24

### Однакові іконки — 19:02 UTC

**Summary:** Усі іконки тепер контурні й лише чотирьох розмірів — у Figma і в застосунку.
**Details:** За рішенням Марії замість масивних іконок — контурні: «Аналітика» (insert_chart), «Каса» (calculate), «Продано» (paid), «Персонал» (badge). Розмірів іконок замість семи лишилося чотири: 14 (мітки, малі капсули, галочки), 20 (кнопки, плашки, фільтри), 24 (звичайні), 32 (великі). Правило записано в дизайн-декларацію, тест не пропускає інших розмірів.

## 2026-12-23

### Однакові відступи в картках — 15:09 UTC

**Summary:** Картки на всіх екранах тепер мають однаковий внутрішній відступ.
**Details:** За рішенням Марії внутрішній відступ картки — 12 з усіх боків (раніше частина карток мала 16): вхід, видача, профіль, допомога, Snap & Sell, персонал, аналітика, екрани оператора. Нижні панелі з кнопками й рядки налаштувань не змінено.

### Add surprise lots — 15:07 UTC

**Summary:** Venues can sell a "surprise" pack of leftovers at a fixed price; buyers see the category and a photo, not the exact contents.
**Details:** A two-step wizard on «Лоти» (or «Зробити сюрпризом» from Snap & Sell) picks menu items with photo selection rows, suggests the value and a price from the venue discount in «Ціни лотів», never below the pack's cost floor (sum of the items' floors; a lower typed price is marked «Нижче собівартості»), and takes a pack photo. Buyers see the name, photo and allergens only. Staff see a «Сюрприз» tag in lots, pickup and the shift report; the CSV gains a «Сюрприз» column.
**Technical details:** New staff endpoints for the surprise price quote and the pack photo, a public rate-limited photo route for buyers, and new surprise fields on lots, orders, pickup and the shift report (contract changes marked pending agreement). One database migration adds surprise data. A new required setting gives the public address of the API. Mobile: a new wizard screen and a shared selection-row component.

### Підключення каси Poster — 14:48 UTC

**Summary:** Адміністратор може підключити касу Poster, і товари з її складу щодня самі стають лотами.
**Details:** Підключення каси Poster за ключем і назвою акаунта: сервер перевіряє, що ключ належить саме цьому акаунту. Імпорт меню й залишків за розкладом чи кнопкою «Імпортувати зараз»; лоти — лише з товарів (страви додаються через Snap & Sell). Списання в касі одразу зменшує лот. Журнал імпортів. Екран «Ціни лотів»: знижка закладу, мінімальна націнка; ціна лота не нижча за собівартість. Локальний імітатор Poster.
**Technical details:** Adds role-gated (admin) API endpoints for the POS connection, import journal and pricing settings, plus a public signature-protected Poster webhook. The Worker gets a new import queue with a daily per-venue scheduler. Mobile app: a new «Каса» flow and a «Ціни лотів» screen. Needs a database migration (new tables, new columns on venues, menu items and lots) and new configuration (token encryption key, Poster application secret). Snap & Sell drafts now use the same pricing rule.

## 2026-12-22

### Tidy up menu source labels and stabilise a server test — 10:45 UTC

**Summary:** The "З каси" and "Вручну" menu labels now look balanced, and a server test no longer fails at random.
**Details:** The menu source labels start with a capital letter like all other labels (lowercase text looked pushed down), and "З каси" uses an icon that matches the pencil of "Вручну" in size. In Figma all labels now share one size, padding and text style. The upload-size test now allows for normal memory noise on GitHub while still catching a server that would hold a whole 50 MB upload in memory. No behaviour change.

### Fix new security warnings in app build tools — 10:23 UTC

**Summary:** The app's automatic security check passes again after new warnings appeared in tools used to build and test the app.
**Details:** Two libraries used only at build and test time (plist, used by the iOS project tooling, and parse5, used by the test environment) had new high-severity advisories. They are now pinned to the fixed versions, and other build tools received patch updates within the same Expo SDK. The app itself is unchanged; all tests pass.

### Add venue analytics and the record of leftovers put on sale — 10:01 UTC

**Summary:** Venue admins can see how much the leftovers earned, every sale of the day, what happened to each lot on a shift, and send a table to the accountant.
**Details:** The Analytics tab now shows recovered revenue, saved items and sales by day, plus three new screens: a sales journal grouped by day with a pickup-state filter, a shift report (offered, sold, given out, not picked up, unsold, in pieces and money) and a CSV export for the accountant shared from the phone. Admin only.
**Technical details:** Adds five admin-only read endpoints under the venue analytics API, with a short Redis cache for the summary and trend that keeps working if Redis is down. Three new app screens open from Analytics. Two new app dependencies for sharing the file. Display-only: no database schema change or migration.

## 2026-12-21

### Fix icon inconsistencies — 17:46 UTC

**Summary:** The torch button no longer looks like the Snap & Sell lightning mark, and small labels use simple, readable icons.
**Details:** After an icon audit: the camera and scanner torch now use a flashlight icon and the same wording "ліхтарик"; the "з каси" menu label uses a simple sync icon instead of a detailed till that blurs at 14 px; staff status and menu source labels use the shared Tag component; icon sizes come from theme tokens instead of hard-coded numbers. Figma mockups updated to match. Display-only change.

## 2026-12-20

### Stop incompatible server update suggestions — 08:22 UTC

**Summary:** The update bot no longer proposes server updates that cannot work with the current setup.
**Details:** The bot stops suggesting new major versions of TypeScript (the test tool does not support them yet) and of Node type definitions (the server runs on Node 24). Minor and patch updates still arrive weekly. No code change.

### Add the platform operator role — 08:09 UTC

**Summary:** A platform operator can now connect venues, see them on a map, pause or resume them, manage their admins and issue keys for the buyers app — all from the phone.
**Details:** New role in the same app: venues as a map or list with active lot counts, a two-step "new venue" wizard (place on the map, address filled in from the point, optional photo, first admin), editing a venue, suspend/resume with confirmation (staff locked out, lots hidden from buyers), adding admins and resetting their passwords, API keys shown once with copy. The first operator is created only from the terminal.
**Technical details:** New operator-only API area (venues, venue photo, admins, API keys) and a database migration (operator role without a venue, venue suspension, version and photo). Every operator action goes to the security log. App: new operator screens with Apple Maps on iPhone; new dependencies react-native-maps, expo-location, expo-clipboard. The buyers' feed format is unchanged.

## 2026-12-18

### Redesign confirmation dialogs — 18:54 UTC

**Summary:** Confirmation windows (leaving without saving, turning off an account, anonymising a cashier) now share one clear design with an icon and full-width buttons.
**Details:** All confirmation windows follow the approved Figma design: white card, an icon plate on top (red for risky actions), centred title and short text with the person's name or count highlighted, a filled main button and an outlined Cancel button. Wording was cleaned up: "Вимкнути обліковий запис?", "Вийти без збереження", "Лишитися". Display-only change.

### Notify staff about new orders — 18:12 UTC

**Summary:** Cashiers and admins now see a card and hear a sound when a buyer books a lot, without refreshing the app.
**Details:** While the app is open, it checks for new orders every 15 seconds. A new order shows a light card with a sound, and the «Видача» tab shows how many orders await pickup. A separate «Очікують видачі» screen lists today's orders, nearest pickup first, and expired ones are marked «Вікно минуло». The order screen never shows the pickup code. The «Нові замовлення» switch turns off the card and the sound.

## 2026-12-15

### Add Snap & Sell with the server — 13:12 UTC

**Summary:** A cashier photographs the display case, and the server recognises the dishes and prepares draft lots to check and publish.
**Details:** The photo goes to the server and is stored privately. A background worker asks Google Gemini, using the free plan only and at most 400 requests a day. Menu dishes become drafts at half the menu price, with pickup until 21:00. Dishes it is unsure of, or that are not on the menu, go to «Перевірте». A suggested bundle can be added with one tap. If recognition is unavailable, lots can still be added by hand.

## 2026-12-11

### Show the menu category of lots in the marketplace feed — 15:06 UTC

**Summary:** Lots made from a menu dish now tell the customer app which category they belong to, such as "Pastry".
**Details:** The marketplace feed and single-lot view now fill the category field with the name of the menu item's category. Bundles and lots not linked to a menu item keep an empty category, as the contract with the customer app allows. Renaming a category does not by itself resend already published lots.

### Add Postman checks for the marketplace contract — 14:52 UTC

**Summary:** One click now checks that the customer-side system can talk to ours exactly as agreed.
**Details:** Adds a Postman collection for the five calls between the B2B and B2C systems: successful scenarios and the main errors, each answer compared with the contract, plus a Ukrainian instruction. Run locally: 44 requests, 126 checks, all passed. Known gap: a lot's category is always empty.
**Technical details:** Test assets only; no application code, database or deployment changes.

### Link lots to menu items — 14:33 UTC

**Summary:** A lot can now be made from a dish in the menu, and its price can never be higher than the dish's regular price.
**Details:** Creating a lot with a menu item now checks that the item belongs to the same venue (otherwise not found) and that the lot price does not exceed the menu price (otherwise a validation error on the price); changing the price of such a lot is checked the same way. Deleting the menu item keeps the lot, without the link.
**Technical details:** Changes one existing staff API endpoint pair (create and edit lot); no database or deployment changes.

### Add the venue menu on the server — 09:55 UTC

**Summary:** The menu (categories and dishes) is now stored on the server, and the app shows and edits the real menu when it works with the server.
**Details:** New server sections for menu categories and dishes: list, add, edit, delete. Only the administrator can change them; a cashier can only read them; each venue sees only its own menu. Edits made at the same time by two people are caught instead of being lost. The test venue gets a demo menu of 8 dishes. In server mode the app reads and saves the menu through the server and honestly shows the cash register as not connected.

### Apply server library updates and stop incompatible update suggestions — 09:34 UTC

**Summary:** Three server library updates are applied, and the update bot no longer suggests versions the app's toolkit cannot use.
**Details:** Server: @nestjs/config 12.1.1, @nestjs/cli 12.0.15, typescript-eslint 8.75.0. App tests: js-yaml 5.5.1. The newer code checker flagged four places where objects were passed without being created properly (two test setups, one test stub and the order pickup reference); they are rewritten, with no change in behaviour. Dependabot now skips major updates of TypeScript and ESLint in the app, which Expo SDK 58 does not support.

### Update dependencies and tidy up the update bot — 09:11 UTC

**Summary:** Eight small library updates suggested by the update bot are applied, and the bot will now send fewer, grouped suggestions.
**Details:** Server: eslint, ioredis, ts-jest, supertest (patch/minor). App: react-native 0.88.2 and jest-expo 58.0.16 (the versions Expo SDK 58 expects), Testing Library 14.1.1. CI: markdownlint action 25.1.0. Dependabot now groups minor and patch updates into one PR per folder and skips packages pinned by Expo (react, react-native, expo-*, async-storage), which must be updated through Expo.

### Make Maestro click-through scenarios pass on the simulator — 09:08 UTC

**Summary:** The two automatic click-through checks of the app (cashier hands out an order, admin opens “New cashier”) now actually run and pass.
**Details:** First real run of the Maestro scenarios on the iOS simulator. Fixed three steps: sign-in now submits with the Return key, the iOS “Save Password?” sheet is closed when it appears, and the admin flow finds the “Staff” row by pattern and scrolls to “Add cashier”. Setup instructions for Java and Maestro added. Result: 2/2 scenarios pass.

### Connect lots, pickup and staff screens to the real server — 09:07 UTC

**Summary:** In server mode the app now works with real lots, order pickup and staff accounts instead of demo data.
**Details:** Lots (list, draft, edit, publish, withdraw), pickup by QR or code and staff now use the backend API. "Undo" after publishing returns a lot to drafts on the server while nobody has bought it; once there is an order, the cashier is told it can only be withdrawn. Rejected data and missing access get their own messages, not "no connection". Snap & Sell shows a "not available yet" screen. Menu, analytics and POS stay on demo data.

## 2026-12-10

### Fix missing gap between button icon and label — 17:25 UTC

**Summary:** Buttons with an icon now have a small space between the icon and the text.
**Details:** Shared button component: the label offset now accounts for the icon, so every button with an icon (for example «Ввести код вручну») has an 8 pt gap, as in Material 3 and the design system. Buttons without an icon are unchanged.

### Add automatic safety checks on every pull request — 17:08 UTC

**Summary:** Every pull request is now checked automatically: the server and the app must match the API description, test coverage cannot drop, and risky dependencies are flagged.
**Details:** Server tests validate every response against the API description and the agreement with the marketplace team; app test data is checked against the same description. CI fails if test coverage falls more than 2% below today's level or if a dependency has a known serious vulnerability; Dependabot suggests updates weekly. Two Maestro click-through scenarios (cashier hands out an order, admin opens "New cashier") run on the simulator.
**Technical details:** Test and CI only: two dev-only test libraries, coverage thresholds and an audit step in both CI pipelines, the mobile pipeline now runs on every PR. Security patch update of the server framework (minor version) and lockfile fixes. One missing 400 response added to the API description. No database or deployment changes.

### Make buttons and fields look the same across the staff app — 16:28 UTC

**Summary:** All buttons and input fields in the staff app now look and behave the same, and Maria's eight design remarks are fixed.
**Details:** One shared button (filled, outlined, text, tonal; 56 high for main actions, 48 in cards) and one shared input field (rounded 12, thin border also in focus, error icon, hint under the field only when there is text). Soft shadow and sizes now come from the design tokens. Fixed: equal metric cards, code field at the top, recognition screen per Figma, equal "Перевірте" fields, bundle suggestion on top, menu spacing, empty-state buttons, web nested-button error.
**Technical details:** Front end only: two new shared UI components replace per-screen buttons and fields on about twenty screens; the theme gains a soft-shadow token and named sizes. No API, database, dependency or deployment changes.

### Add order confirmation and pickup by QR code — 16:23 UTC

**Summary:** Purchases from the customer app now reduce the stock of a lot, customers get a QR code, and cashiers can check and hand over orders by scanning it or typing a short code.
**Details:** The marketplace confirms a purchase (a repeat of the same order is not counted twice; too little stock is refused) and fetches a QR picture with a short code. Cashiers look up an order before handing it over and confirm the pickup; one order cannot be given out twice, late pickup needs a deliberate choice, and typing codes is limited to 10 tries a minute. The «today» counter shows orders given out.
**Technical details:** Adds two API-key endpoints for the marketplace (confirm purchase, get QR) and two staff endpoints (look up, redeem); the daily summary endpoint now counts redemptions. New database migration with orders, QR token hashes and an append-only pickup log. New server secret QR_TOKEN_SECRET and one new library for QR images. Deployment needs the migration and the new secret.

## 2026-12-07

### Add real sign-out for staff — 13:33 UTC

**Summary:** Tapping "Вийти" in the staff app now ends the session on the server too, not just on the phone.
**Details:** On sign-out the app tells the server, which cancels this login's keys, so a copied key from that phone no longer works. Other phones of the same employee stay signed in. If there is no internet, the app still signs out on the phone after at most 5 seconds. The server always answers "done", so it never reveals whether a session existed.
**Technical details:** One new public endpoint `POST /v1/auth/logout` in docs/api/openapi.yaml (takes the refresh token, revokes its whole token chain, always 204). The mobile app calls it from sign-out with a short timeout. No database, schema, dependency or deployment changes; the B2C contract is unchanged.

### Fix dead ends and lost work when leaving screens — 13:23 UTC

**Summary:** The app no longer leaves you stuck on a loading or failed lot screen, and it asks before throwing away unsaved work.
**Details:** The lot screen always shows a Back button and a "Try again" button if it fails to open. Closing "Found in photo" with unchecked items, or leaving a lot or menu item with unsaved edits, now asks for confirmation. After saving or publishing, the Back gesture no longer returns to an old results screen. The camera shows a progress message while the photo is sent.
**Technical details:** Mobile app only: no API, schema or deployment changes. New reusable confirmation dialog; navigation after save/publish now returns to the existing Lots tab instead of stacking a second copy.

### Add staff management and manual draft lots to the mobile app — 08:15 UTC

**Summary:** Admins can now add, switch off and anonymize cashiers in the app, and staff can add a lot by hand with a photo from the phone gallery.
**Details:** New «Персонал» section in admin settings: list of cashiers with status, a switch to turn sign-in on or off (with confirmation), «Додати касира» with name, login and a temporary password of at least 12 characters, and a cashier screen that anonymizes the person on request. «Нова чернетка» now takes a gallery photo, pickup time, regular and new price. Icons beside text are centred.
**Technical details:** Four new admin-only screens and one reworked draft screen in the mobile app. Data still comes from the built-in mock that mirrors the `/v1/venue/staff` API contract; no server, database or deployment changes.

### Add lots and the marketplace feed to the backend — 08:08 UTC

**Summary:** Staff can now create, edit, publish and withdraw lots, and the marketplace app can pick up published lots.
**Details:** Staff create a draft lot or a two-to-three item bundle, edit it, publish it and withdraw it. If two people edit the same lot at once, the second gets a clear conflict instead of overwriting. The marketplace (Тема 1) reads new and changed lots page by page with its own access key, which can be revoked at any time. "My day" now counts the lots an employee published today. Menu items and categories come in a separate task.
**Technical details:** New role-gated `/v1/venue/lots*` endpoints (admin and cashier) and two API-key endpoints for the B2C module (`/v1/lots/feed`, `/v1/lots/{id}`) per docs/api/openapi.yaml and contracts/b2c-contract.yaml, which is unchanged. Database change: a migration adds lots, bundle items, lot status history and API keys (only key hashes are stored). New commands create, list and revoke B2C keys. No new dependencies or environment variables.

### Connect mobile login and profile to the backend — 08:06 UTC

**Summary:** Staff can now sign in to the mobile app with their real account, and the app remembers them after a restart.
**Details:** Login and the profile screen talk to the real server when the app is switched to backend mode; other screens stay on test data for now. Sign-in keys are kept in the phone's secure storage, renewed silently every 15 minutes, and erased on sign-out. Wrong password, locked account, too many attempts and no connection show the existing messages.
**Technical details:** Mobile app only, no backend or database change. Uses the existing login, token refresh, `/v1/venue/me` and `/v1/venue/me/today` endpoints. New dependency `expo-secure-store`. A data-source switch (`EXPO_PUBLIC_DATA_SOURCE`, `EXPO_PUBLIC_API_URL`) keeps test data as the default. Sign-out does not yet revoke the session on the server: the contract has no logout endpoint.

## 2026-12-05

### Add staff login and roles to the backend — 17:13 UTC

**Summary:** Cashiers and admins can now sign in to the server, and each role only sees what it is allowed to.
**Details:** Adds sign-in and session renewal for venue staff, with lockout after five wrong passwords and request limits. Admins can list, create, rename, deactivate and anonymize cashier accounts; every employee can read their own profile and today's summary (counters stay at zero until lots and orders exist). A command creates the first admin of a venue, and a demo seed matches the mobile app's test logins.
**Technical details:** New public endpoints for login and token refresh, and role-gated `/v1/venue/me*` and `/v1/venue/staff*` endpoints, following docs/api/openapi.yaml. Database change: the first migration creates the `b2b` schema with venues, staff accounts and refresh tokens. New environment variables for the RS256 signing keys. CI now runs the backend tests against real PostgreSQL and Redis.
