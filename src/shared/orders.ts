/** Order status names as the shopper reads them (Salla status slugs). */
export const ORDER_STATUS_AR: Record<string, string> = {
  payment_pending: "بانتظار الدفع",
  under_review: "بانتظار المراجعة",
  in_progress: "قيد التنفيذ",
  completed: "تم التنفيذ",
  delivering: "جاري التوصيل",
  delivered: "تم التوصيل",
  shipped: "تم الشحن",
  canceled: "ملغي",
  cancelled: "ملغي",
  refunded: "مسترجع",
  restored: "مسترجع",
  restoring: "قيد الاسترجاع",
};
