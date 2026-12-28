import AboutMe from "./components/AboutMe";
import Credits from "./components/Credits";
import Experience from "./components/Experience";
import Intro from "./components/Intro";
import Projects from "./components/Projects";
import { useReducedMotion } from "./useReducedMotion";
import { useSmoothScroll } from "./useSmoothScroll";

export default function App() {
  const reducedMotion = useReducedMotion();
  const scrollTo = useSmoothScroll(!reducedMotion);

  return (
    <div className="font-sans" style={{ backgroundColor: "#5da5d5" }}>
      <Intro reducedMotion={reducedMotion} scrollTo={scrollTo}>
        <AboutMe />
      </Intro>
      <Experience />
      <Projects />
      <Credits />
    </div>
  );
}
