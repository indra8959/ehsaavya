import { useEffect } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { useCatalog } from './books.jsx';

const storefrontTitles = {
  '/cart': 'Your cart',
  '/orders': 'Your orders',
  '/profile': 'My profile',
  '/privacy-policy': 'Privacy Policy',
  '/terms-and-conditions': 'Terms & Conditions',
  '/login': 'Sign in',
  '/signup': 'Create an account',
  '/signup/verify': 'Verify your email',
  '/forgot-password': 'Reset your password',
  '/forgot-password/verify': 'Verify your reset code',
  '/complete-profile': 'Complete your profile',
};

const adminTitles = {
  '/admin': 'Orders',
  '/admin/products': 'Products',
  '/admin/users': 'Users',
  '/admin/analytics': 'Website analytics',
  '/admin/qr': 'QR code generator',
};

export function usePageTitle(title) {
  useEffect(() => {
    if (title !== null) document.title = title ? `${title} · Ehsaavya` : 'Ehsaavya';
  }, [title]);
}

export function StorefrontPageTitle() {
  const { pathname } = useLocation();
  const { books } = useCatalog();
  const path = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  const product = matchPath('/products/:productId', path);
  const title = storefrontTitles[path]
    ?? (product && (books.find(book => book.id === product.params.productId)?.title || 'Storybook'))
    ?? (matchPath('/orders/:orderId/customize', path) && 'Customize your book')
    ?? (matchPath('/orders/:orderId/files/:fileId', path) && 'Order attachment')
    ?? (matchPath('/orders/:orderId', path) && 'Order details')
    ?? (matchPath('/gallery/:galleryId', path) && 'Shared gallery')
    ?? '';
  usePageTitle(path === '/checkout' || matchPath('/admin/*', path) ? null : title);
  return null;
}

export function useAdminPageTitle(signedIn, loading) {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/+$/, '').toLowerCase();
  const page = adminTitles[path]
    ?? (matchPath('/admin/orders/:orderId/chat-book/:documentId?', path) && 'Chats book')
    ?? (matchPath('/admin/orders/:orderId/scanned-files', path) && 'Scanned files')
    ?? (matchPath('/admin/orders/:orderId', path) && 'Order details');
  usePageTitle(loading ? 'Admin' : signedIn ? [page, 'Admin'].filter(Boolean).join(' · ') : 'Admin sign in');
}
