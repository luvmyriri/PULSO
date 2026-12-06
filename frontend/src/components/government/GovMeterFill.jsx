import { useLayoutEffect, useRef } from 'react';
import { dur, gsap, isMotionDisabled } from './govMotion';

export default function GovMeterFill({ as: Element = 'i', width, ...props }) {
    const fill = useRef(null);

    useLayoutEffect(() => {
        const element = fill.current;
        if (!element || parseFloat(width) <= 0 || isMotionDisabled()) return;

        gsap.killTweensOf(element);
        const rect = element.getBoundingClientRect();
        if (rect.top > window.innerHeight + 60 || rect.bottom < -40) {
            return undefined;
        }
        const tween = gsap.fromTo(
            element,
            { scaleX: 0, transformOrigin: 'left center' },
            {
                scaleX: 1,
                duration: dur(0.65),
                delay: 0.16,
                ease: 'expo.out',
                clearProps: 'transform',
            },
        );
        return () => tween.kill();
    }, [width]);

    return <Element {...props} ref={fill} style={{ width }}/>;
}
