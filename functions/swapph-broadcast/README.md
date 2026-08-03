# swapph-broadcast

Разовая рассылка владельцам активных объявлений.

Защита: вызвать может только держатель `service_role` ключа — функция
декодирует JWT из заголовка `Authorization` и проверяет `role`.

```bash
# посчитать получателей, ничего не отправляя
curl -X POST '.../functions/v1/swapph-broadcast' \
  -H "Authorization: Bearer $SERVICE_KEY" \
  -H 'Content-Type: application/json' -d '{"dryRun":true}'

# отправить
curl -X POST '.../functions/v1/swapph-broadcast' \
  -H "Authorization: Bearer $SERVICE_KEY" \
  -H 'Content-Type: application/json' -d '{}'
```

Язык сообщения выбирается по языку объявлений самого человека.

Ответ содержит `sent_to` и `failed` с причинами. Типичные причины недоставки:
`chat not found` (человек никогда не открывал диалог с ботом) и
`bot was blocked by the user`.

Текст рассылки лежит прямо в `index.ts` — правится под каждую отправку.

Первая отправка: 03.08.2026, 12 владельцев, доставлено 10.
