import React from "react";
import { useCart } from "../model/cartStore";
import { useNavigation } from "@app/router/NavigationContext";
import type { CartItem } from "@core/types";
import { THEME_GRADIENTS, calculateOrderPricing } from "../../../core/config";
import { formatINR } from "../../../shared/utils/format";
import { Modal, Button, Badge } from "../../../shared/ui";

// ─── Single line item ─────────────────────────────────────────────────────────
const DrawerItem: React.FC<{ item: CartItem }> = ({ item }) => {
  const { updateQty, removeFromCart } = useCart();
  const { medicine, quantity } = item;

  return (
    <li className="flex items-start gap-3 py-3 border-b border-stone-100 last:border-0">
      {/* Remedy initial badge */}
      <div
        className="w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center text-xs font-bold text-white"
        style={{ background: THEME_GRADIENTS.PRIMARY_SHORT }}
        aria-hidden="true"
      >
        {medicine.name.charAt(0)}
      </div>

      <div className="flex-1 min-w-0">
        <p className="text-stone-800 font-semibold text-sm leading-tight truncate">
          {medicine.name}
        </p>
        <p className="text-stone-500 text-xs mt-0.5">
          {medicine.potency} · {medicine.formulation}
        </p>
        <p className="text-sage-700 font-bold text-sm mt-1">
          {formatINR(medicine.priceINR * quantity)}
        </p>
      </div>

      {/* Quantity stepper */}
      <div className="flex items-center gap-1 flex-shrink-0">
        <button
          onClick={() => updateQty(medicine.id, quantity - 1)}
          className="w-7 h-7 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold text-base
            flex items-center justify-center transition-colors active:scale-90"
          aria-label={`Decrease quantity of ${medicine.name}`}
        >
          −
        </button>
        <span
          className="w-6 text-center text-sm font-semibold text-stone-700"
          aria-label={`Quantity: ${quantity}`}
        >
          {quantity}
        </span>
        <button
          onClick={() => updateQty(medicine.id, quantity + 1)}
          className="w-7 h-7 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold text-base
            flex items-center justify-center transition-colors active:scale-90"
          aria-label={`Increase quantity of ${medicine.name}`}
        >
          +
        </button>
        <button
          onClick={() => removeFromCart(medicine.id)}
          className="w-7 h-7 rounded-lg hover:bg-red-50 text-stone-300 hover:text-red-500
            flex items-center justify-center transition-colors ml-0.5"
          aria-label={`Remove ${medicine.name} from cart`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </li>
  );
};

// ─── CartDrawer ───────────────────────────────────────────────────────────────
/**
 * Slide-over preview cart drawer.
 * - Reads isCartOpen, cart, cartSubtotalINR from SSOT context.
 * - "View Full Cart" button navigates to 'cart-page' via context.
 * - Traps focus inside the dialog when open for accessibility.
 * - Closes on Escape key and backdrop click.
 */
export const CartDrawer: React.FC = () => {
  const { isCartOpen, cart, cartSubtotalINR, closeCart } = useCart();
  const { navigateTo } = useNavigation();
  const pricing = calculateOrderPricing(cartSubtotalINR);

  const handleViewFullCart = () => {
    closeCart();
    navigateTo("cart-page");
  };

  return (
    <Modal
      isOpen={isCartOpen}
      onClose={closeCart}
      presentation="drawer"
      ariaLabel="Cart preview"
      size="sm"
      className="max-w-[400px]"
      title={
          <span className="flex items-center gap-2">
            <span className="text-xl" role="img" aria-label="Cart">🛒</span>
            <span>Your Cart</span>
            <Badge variant="success" size="sm">
              {cart.reduce((s, c) => s + c.quantity, 0)}
            </Badge>
          </span>
      }
      footer={cart.length > 0 ? (
          <div className="w-full space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-stone-500">Subtotal</span>
              <span className="font-bold text-stone-800">
                {formatINR(cartSubtotalINR)}
              </span>
            </div>
            <div className="flex justify-between text-xs text-stone-500">
              <span>Shipping</span>
              <span className="text-sage-600 font-medium">
                {pricing.isFreeShipping ? "Free" : formatINR(pricing.shipping)}
              </span>
            </div>

            {/* Primary CTA: View Full Cart */}
            <Button
              id="view-full-cart-btn"
              variant="primary"
              size="lg"
              fullWidth
              onClick={handleViewFullCart}
              aria-label="View full cart and proceed to checkout"
            >
              View Full Cart →
            </Button>

            <Button
              id="cart-continue-shopping"
              variant="ghost"
              size="md"
              fullWidth
              onClick={closeCart}
            >
              Continue Shopping
            </Button>
          </div>
      ) : undefined}
    >
      {cart.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-4 text-center py-12">
          <span className="text-5xl" role="img" aria-label="Empty basket">🧺</span>
          <p className="text-stone-500 font-medium text-sm">Your cart is empty.</p>
          <p className="text-stone-500 text-xs">Browse remedies to add items.</p>
        </div>
      ) : (
        <ul aria-label="Cart items">
          {cart.map((item) => <DrawerItem key={item.medicine.id} item={item} />)}
        </ul>
      )}
    </Modal>
  );
};

export default CartDrawer;
