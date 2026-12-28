/** The words that change by themselves in a message, by plain names (the codes stay behind the buttons). */
export const VARIABLE_CHIPS: Array<{ key: string; label: string; code: string }> = [
  { key: "first_name", label: "اسم الشخص", code: "{{first_name|يا غالي}}" },
  { key: "username", label: "يوزر الشخص", code: "{{username|يا غالي}}" },
  { key: "account_username", label: "يوزر حسابك", code: "{{account_username}}" },
  { key: "account_link", label: "رابط حسابك", code: "{{account_link}}" },
  { key: "content_url", label: "رابط المحتوى", code: "{{content_url}}" },
];
