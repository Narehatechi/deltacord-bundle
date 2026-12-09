/**
 * Eases its children in when they first appear: a fade while rising a few pixels. Drawn on the
 * native side (useNativeDriver), so it stays smooth even while the page is busy loading.
 * With Animations > Deltacord screens off, children just appear.
 */
import { useEffect, useRef } from "react";
import { Animated, Easing } from "react-native";

import { isOn } from "./animations";

export default function Entrance({ children, delay = 0, rise = 14 }: { children: React.ReactNode; delay?: number; rise?: number; }) {
    const on = useRef(isOn("screens")).current;
    const progress = useRef(new Animated.Value(on ? 0 : 1)).current;

    useEffect(() => {
        if (!on) return;
        const run = Animated.timing(progress, {
            toValue: 1,
            duration: 320,
            delay,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
        });
        run.start();
        return () => run.stop();
    }, []);

    if (!on) return <>{children}</>;
    return <Animated.View style={{
        flex: 1,
        opacity: progress,
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) }],
    }}>
        {children}
    </Animated.View>;
}
